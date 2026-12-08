import { useCallback, useEffect, useRef, useState } from 'react'
import { io } from 'socket.io-client'
import { FileText, LoaderCircle, MessagesSquare } from 'lucide-react'
import { API, request, sortable, uploadFile } from './api.js'
import { Rail, Sidebar, TopBar } from './components/Sidebar.jsx'
import Thread from './components/Thread.jsx'
import Assistant from './components/Assistant.jsx'
import { AuthScreen, DetailsDialog, HelpDialog, NewChatDialog, NotificationsDialog, ReportDialog, SettingsDialog } from './components/Dialogs.jsx'
import { Brand, Modal, Toasts } from './components/ui.jsx'

const tokenKey = 'connectai.session'
const pairKey = 'connectai.pairedSession'
const inviteKey = 'connectai.pendingInvite'
const noDemoKey = 'connectai.exited-demo'
const empty = { key: '', messages: [], before: null }
const merge = (left, right) => [...new Map([...left, ...right].map(item => [item.id, item])).values()].sort(sortable)
const chatPath = id => '/chats/' + encodeURIComponent(id)
const readCache = (key) => localStorage.getItem(key)
const makeLink = (key, value) => {
  const link = new URL(window.location.pathname, window.location.origin)
  link.hash = new URLSearchParams({ [key]: value }).toString()
  return link.href
}

export default function App() {
  const [session, setSession] = useState(null)
  const [config, setConfig] = useState({})
  const [booting, setBooting] = useState(true)
  const [bootError, setBootError] = useState('')
  const [chats, setChats] = useState([])
  const [listLoading, setListLoading] = useState(true)
  const [listError, setListError] = useState('')
  const [activeId, setActiveId] = useState(null)
  const [mode, setMode] = useState('messages')
  const [filter, setFilter] = useState('All')
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [history, setHistory] = useState(empty)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [historyError, setHistoryError] = useState('')
  const [typing, setTyping] = useState({})
  const [connected, setConnected] = useState(false)
  const [mobileChat, setMobileChat] = useState(false)
  const [assistantOpen, setAssistantOpen] = useState(() => window.innerWidth >= 1080)
  const [assistantHistory, setAssistantHistory] = useState([])
  const [assistantError, setAssistantError] = useState('')
  const [assistantLoading, setAssistantLoading] = useState(false)
  const [assistantBusy, setAssistantBusy] = useState(false)
  const [assistantIntent, setAssistantIntent] = useState(null)
  const [composerAction, setComposerAction] = useState(null)
  const [dialog, setDialog] = useState(null)
  const [pendingInvite, setPendingInvite] = useState(() => sessionStorage.getItem(inviteKey))
  const [inviteBusy, setInviteBusy] = useState(false)
  const [pairBusy, setPairBusy] = useState(false)
  const [themeBusy, setThemeBusy] = useState(false)
  const [toasts, setToasts] = useState([])
  const [visible, setVisible] = useState(!document.hidden)
  const socket = useRef(null)
  const searchRef = useRef()
  const live = useRef({})
  const readMarker = useRef('')
  const pageRequest = useRef(null)
  const chatsRequest = useRef(0)
  const updateDelay = useRef()
  const typingTimers = useRef(new Map())
  const retryId = useRef(null)
  const approvalWait = useRef(null)
  const token = session?.token
  const user = session?.user
  const chat = chats.find(item => item.id === activeId)
  const historyKey = (activeId || '') + '|' + search.trim()
  const messages = history.key === historyKey ? history.messages : []
  const threadLoading = Boolean(chat) && (historyLoading || history.key !== historyKey) && !historyError
  live.current = { token, user, chat, activeId, historyKey, search, chats, mobileChat, visible }

  const removeToast = useCallback(id => setToasts(current => current.filter(item => item.id !== id)), [])
  const notify = useCallback((text, error = false) => {
    const id = crypto.randomUUID()
    setToasts(current => [...current.slice(-2), { id, text, error }])
    setTimeout(() => removeToast(id), 5200)
  }, [removeToast])
  const resetWorkspace = useCallback(() => {
    approvalWait.current?.(false)
    approvalWait.current = null
    setChats([])
    setActiveId(null)
    setHistory(empty)
    setAssistantHistory([])
    setAssistantIntent(null)
    setMobileChat(false)
    setFilter('All')
    setMode('messages')
    setQuery('')
    setSearch('')
    setDialog(null)
    setListLoading(true)
  }, [])
  function adopt(data, isolated = false) {
    resetWorkspace()
    if (isolated) sessionStorage.setItem(pairKey, data.token)
    else {
      sessionStorage.removeItem(pairKey)
      localStorage.setItem(tokenKey, data.token)
    }
    setSession(data)
  }
  async function login(path, body) {
    const data = await request(path, { method: 'POST', body })
    setBootError('')
    adopt(data)
  }
  async function boot() {
    setBooting(true)
    setBootError('')
    try {
      const options = await request('/config')
      setConfig(options)
      const params = new URLSearchParams(window.location.hash.slice(1))
      const explicitDemo = new URLSearchParams(window.location.search).get('demo') === '1'
      if (explicitDemo) window.history.replaceState({}, '', window.location.pathname)
      const incomingInvite = params.get('invite') || sessionStorage.getItem(inviteKey)
      if (incomingInvite) {
        sessionStorage.setItem(inviteKey, incomingInvite)
        setPendingInvite(incomingInvite)
        if (params.has('invite')) window.history.replaceState({}, '', window.location.pathname)
      }
      if (params.has('demoJoin')) {
        window.history.replaceState({}, '', window.location.pathname)
        if (options.demo) {
          const data = await request('/auth/demo/join', { method: 'POST', body: { join: params.get('demoJoin') } })
          adopt(data, true)
          return
        }
      }
      const stores = incomingInvite ? [[localStorage, tokenKey]] : [[sessionStorage, pairKey], [localStorage, tokenKey]]
      for (const [store, key] of stores) {
        const saved = store.getItem(key)
        if (!saved) continue
        try {
          const user = await request('/auth/me', { token: saved })
          if (incomingInvite && user.demo) break
          setSession({ token: saved, user })
          return
        } catch (error) {
          if (error.status !== 401) throw error
          store.removeItem(key)
        }
      }
      if (options.demo && (explicitDemo || !readCache(noDemoKey)) && !incomingInvite) await login('/auth/demo')
    } catch (error) { setBootError(error.message) }
    finally { setBooting(false) }
  }
  useEffect(() => { boot() }, [])
  useEffect(() => {
    const theme = user?.settings.theme || 'dark'
    document.documentElement.dataset.theme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#ffffff' : '#080a09')
  }, [user?.settings.theme])
  useEffect(() => {
    const onVisible = () => setVisible(!document.hidden)
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  const api = useCallback((path, options = {}) => request(path, { ...options, token: live.current.token }), [])
  const refreshChats = useCallback(async () => {
    const token = live.current.token
    if (!token) return
    const generation = ++chatsRequest.current
    try {
      const result = await request('/chats', { token })
      if (live.current.token !== token || generation !== chatsRequest.current) return
      setListError('')
      setChats(result)
      setActiveId(previous => result.some(item => item.id === previous) ? previous : result.find(item => !item.prefs.archived)?.id || null)
    } catch (error) {
      if (live.current.token !== token || generation !== chatsRequest.current) return
      if (error.status === 401) {
        if (sessionStorage.getItem(pairKey) === token) sessionStorage.removeItem(pairKey)
        else if (localStorage.getItem(tokenKey) === token) localStorage.removeItem(tokenKey)
        resetWorkspace()
        setSession(null)
        notify(error.message, true)
      } else setListError(error.message)
    } finally {
      if (live.current.token === token && generation === chatsRequest.current) setListLoading(false)
    }
  }, [notify, resetWorkspace])
  const refreshSoon = useCallback(() => {
    if (updateDelay.current) return
    updateDelay.current = setTimeout(() => { updateDelay.current = undefined; refreshChats() }, 150)
  }, [refreshChats])

  const fetchHistory = useCallback(async ({ more = false, cursor = null, quiet = false, key = live.current.historyKey } = {}) => {
    const { activeId: id, search, token } = live.current
    if (!id || !token) return
    if (more && pageRequest.current) return
    pageRequest.current?.abort()
    const controller = new AbortController()
    pageRequest.current = controller
    if (!quiet && !more) setHistoryLoading(true)
    if (!quiet) setHistoryError('')
    const params = new URLSearchParams()
    if (search.trim()) params.set('q', search.trim())
    if (cursor) params.set('before', cursor)
    try {
      const data = await request(chatPath(id) + '/messages?' + params, { token, signal: controller.signal })
      if (controller.signal.aborted || live.current.historyKey !== key || live.current.token !== token) return
      setHistory(current => {
        const populated = current.key === key
        if (more && populated) return { key, messages: merge(data.messages, current.messages), before: data.before }
        if (quiet && populated && current.messages.length > 50) {
          const first = data.messages[0]
          const older = first ? current.messages.filter(item => sortable(item, first) < 0) : []
          return { key, messages: merge(older, data.messages), before: older.length ? current.before : data.before }
        }
        const existing = populated && !search.trim() && !quiet ? current.messages : []
        return { key, messages: merge(existing, data.messages), before: data.before }
      })
    } catch (error) {
      if (error.name !== 'AbortError') {
        if (quiet || more) notify(error.message, true)
        else setHistoryError(error.message)
      }
    } finally {
      if (pageRequest.current === controller) {
        pageRequest.current = null
        if (live.current.historyKey === key) setHistoryLoading(false)
      }
    }
  }, [notify])

  useEffect(() => {
    if (!token || !activeId) return
    if (search.trim()) setHistoryLoading(true)
    const timer = setTimeout(() => fetchHistory({ key: historyKey }), search.trim() ? 220 : 0)
    return () => { clearTimeout(timer); pageRequest.current?.abort(); pageRequest.current = null }
  }, [token, activeId, historyKey, search, fetchHistory])

  useEffect(() => {
    if (!token) return
    const onVercel = import.meta.env.VITE_CONNECTAI_VERCEL === 'true'
    const connection = io(API || window.location.origin, {
      auth: { token },
      ...(onVercel ? { path: '/api/connectai/socket.io', transports: ['websocket'] } : {}),
    })
    const presenceRefresh = onVercel ? setInterval(refreshChats, 45_000) : null
    socket.current = connection
    connection.on('connect', () => {
      setConnected(true)
      refreshChats()
      if (!pageRequest.current) fetchHistory({ quiet: true })
    })
    connection.on('disconnect', () => setConnected(false))
    connection.on('connect_error', () => setConnected(false))
    function apply(item, updated = false) {
      const state = live.current
      if (state.activeId === item.chatId && !state.search.trim()) {
        setHistory(current => {
          const history = current.key === state.historyKey ? current : { key: state.historyKey, messages: [], before: null }
          if (updated && !history.messages.some(message => message.id === item.id)) return history
          const next = merge(history.messages, [item])
          const withReplies = updated ? next.map(message => message.reply?.id === item.id ? { ...message, reply: { ...message.reply, text: item.deleted ? 'Message deleted' : item.text || 'Attachment' } } : message) : next
          return { ...history, messages: withReplies }
        })
      }
      refreshSoon()
    }
    connection.on('message:new', item => {
      apply(item)
      const state = live.current
      if (item.authorId === state.user?.id || !state.user?.settings.notifications) return
      const current = state.chats.find(chat => chat.id === item.chatId)
      const onThread = state.activeId === item.chatId && state.visible && (window.innerWidth >= 680 || state.mobileChat)
      if (current?.prefs.muted || onThread) return
      const name = current?.name || 'New message'
      if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
        try { new Notification(name, { body: item.text || 'Shared an attachment', icon: '/connectai.svg', tag: item.chatId }) }
        catch { notify(name + ' · ' + (item.text || 'Shared an attachment')) }
      } else notify(name + ' · ' + (item.text || 'Shared an attachment'))
    })
    connection.on('message:update', item => apply(item, true))
    connection.on('chat:changed', refreshSoon)
    connection.on('chat:read', data => {
      setChats(current => current.map(item => item.id === data.id ? { ...item, reads: { ...item.reads, [data.userId]: data.at } } : item))
      refreshSoon()
    })
    connection.on('presence', data => setChats(current => current.map(item => ({ ...item, members: item.members.map(person => person.id === data.userId ? { ...person, online: data.online } : person) }))))
    connection.on('chat:typing', data => {
      const id = data.id + '|' + data.userId
      clearTimeout(typingTimers.current.get(id))
      const stop = () => { typingTimers.current.delete(id); setTyping(current => { const next = { ...current }; delete next[id]; return next }) }
      if (!data.active) return stop()
      setTyping(current => ({ ...current, [id]: data }))
      typingTimers.current.set(id, setTimeout(stop, 4200))
    })
    refreshChats()
    return () => {
      connection.disconnect()
      clearInterval(presenceRefresh)
      socket.current = null
      clearTimeout(updateDelay.current)
      updateDelay.current = undefined
      for (const delay of typingTimers.current.values()) clearTimeout(delay)
      typingTimers.current.clear()
      setTyping({})
    }
  }, [token, fetchHistory, refreshChats, refreshSoon, notify])

  useEffect(() => {
    if (!chat || !visible || search.trim() || !messages.length || (window.innerWidth < 680 && !mobileChat)) return
    const latest = messages.at(-1)
    const marker = chat.id + '|' + latest.id
    if (readMarker.current === marker || +new Date(chat.reads[user.id]) >= +new Date(latest.createdAt)) return
    readMarker.current = marker
    api(chatPath(chat.id) + '/read', { method: 'POST', body: { id: latest.id } }).then(refreshSoon).catch(() => { if (readMarker.current === marker) readMarker.current = '' })
  }, [chat, messages, visible, mobileChat, search, user, api, refreshSoon])

  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    setAssistantLoading(true)
    setAssistantError('')
    request('/assistant', { token, signal: controller.signal }).then(setAssistantHistory).catch(error => {
      if (error.name !== 'AbortError') setAssistantError(error.message)
    }).finally(() => { if (!controller.signal.aborted) setAssistantLoading(false) })
    return () => controller.abort()
  }, [token])

  useEffect(() => {
    const shortcut = event => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k' || !live.current.token) return
      event.preventDefault()
      setMobileChat(false)
      requestAnimationFrame(() => searchRef.current?.focus())
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])

  useEffect(() => {
    setComposerAction(null)
    setSearch('')
    retryId.current = null
  }, [activeId])
  useEffect(() => {
    if (token && user && !user.demo && pendingInvite) setDialog({ type: 'acceptInvite' })
  }, [token, user?.demo, pendingInvite])

  function choose(id, archived) {
    if (archived !== undefined) { setMode(archived ? 'archive' : 'messages'); setFilter('All') }
    setActiveId(id)
    setMobileChat(true)
  }
  function changeMode(mode) {
    setMode(mode); setFilter('All'); setQuery(''); setMobileChat(false)
  }
  async function signOut() {
    try { await api('/auth/logout', { method: 'POST' }) } catch (error) { if (error.status !== 401) notify(error.message, true) }
    if (user.pairedDemo) {
      sessionStorage.removeItem(pairKey)
      resetWorkspace()
      setSession(null)
      await boot()
      return
    }
    localStorage.removeItem(tokenKey)
    localStorage.setItem(noDemoKey, 'true')
    resetWorkspace()
    setSession(null)
  }
  async function toggleTheme() {
    const next = user.settings.theme === 'dark' ? 'light' : 'dark'
    setThemeBusy(true)
    try {
      const updated = await api('/profile', { method: 'PATCH', body: { theme: next } })
      setSession(current => current?.token === token ? { ...current, user: updated } : current)
    } catch (error) { notify(error.message, true) }
    finally { setThemeBusy(false) }
  }
  async function launchPair() {
    if (pairBusy) return
    const popup = window.open('about:blank', '_blank')
    if (popup) popup.opener = null
    setPairBusy(true)
    try {
      const { first, join } = await api('/auth/demo/pair', { method: 'POST' })
      const url = makeLink('demoJoin', join)
      adopt(first, true)
      if (popup && !popup.closed) popup.location.replace(url)
      else setDialog({ type: 'pairLink', url })
    } catch (error) {
      if (popup && !popup.closed) popup.close()
      notify(error.message, true)
    } finally { setPairBusy(false) }
  }
  function dismissInvite() {
    sessionStorage.removeItem(inviteKey)
    setPendingInvite(null)
    setDialog(null)
  }
  function openConversation(created) {
    setChats(current => [created, ...current.filter(item => item.id !== created.id)])
    choose(created.id, Boolean(created.prefs.archived))
  }
  async function acceptInvite() {
    setInviteBusy(true)
    try {
      const created = await api('/invites/accept', { method: 'POST', body: { invite: pendingInvite } })
      dismissInvite()
      openConversation(created)
    } catch (error) { notify(error.message, true) }
    finally { setInviteBusy(false) }
  }
  function useItem(item) {
    if (live.current.activeId !== item.chatId || live.current.search.trim()) return
    const key = live.current.historyKey
    setHistory(current => current.key === key ? { ...current, messages: merge(current.messages, [item]).map(message => message.reply?.id === item.id ? { ...message, reply: { ...message.reply, text: item.deleted ? 'Message deleted' : item.text || 'Attachment' } } : message) } : { key, messages: [item], before: null })
    refreshSoon()
  }
  async function send(text, file, action) {
    const id = live.current.activeId
    if (!id) throw new Error('Choose a conversation.')
    if (action?.type === 'edit') {
      useItem(await api(chatPath(id) + '/messages/' + action.message.id, { method: 'PATCH', body: { text } }))
      return
    }
    if (file?.size > 10 * 1024 * 1024) throw new Error('Files must be 10 MB or smaller.')
    const old = retryId.current
    const replyTo = action?.message.id
    const pending = old?.chatId === id && old.text === text && old.file === file && old.replyTo === replyTo ? old : { id: crypto.randomUUID(), chatId: id, text, file, replyTo }
    retryId.current = pending
    if (file && !pending.attachmentId) pending.attachmentId = (await uploadFile(file, token)).id
    const body = { id: pending.id, chatId: id, text, attachmentId: pending.attachmentId, replyTo }
    const viaSocket = socket.current?.connected ? await socket.current.timeout(2500).emitWithAck('message:send', body).catch(() => null) : null
    if (viaSocket?.error) throw new Error(viaSocket.error)
    const item = viaSocket?.item || await api(chatPath(id) + '/messages', { method: 'POST', body })
    retryId.current = null
    useItem(item)
  }
  async function preferences(prefs) {
    try {
      const updated = await api(chatPath(chat.id) + '/preferences', { method: 'PATCH', body: prefs })
      setChats(current => current.map(item => item.id === updated.id ? updated : item))
      if (prefs.archived !== undefined) {
        setMobileChat(false)
        setActiveId(chats.find(item => item.id !== chat.id && Boolean(item.prefs.archived) === (mode === 'archive'))?.id || null)
        notify(prefs.archived ? 'Conversation archived.' : 'Conversation moved to inbox.')
      }
    } catch (error) { notify(error.message, true) }
  }
  async function messageUpdate(message, body) {
    try {
      useItem(await api(chatPath(message.chatId) + '/messages/' + message.id, { method: 'PATCH', body }))
      if (body.delete) notify('Message deleted.')
    } catch (error) { notify(error.message, true) }
  }
  async function ask({ file, ...body }) {
    setAssistantBusy(true)
    try {
      if (file) body.attachmentId = (await uploadFile(file, token)).id
      if (body.chatId || body.action === 'document') {
        const preview = await api('/assistant/preview', { method: 'POST', body })
        if (live.current.token !== token) return false
        const approved = await new Promise(resolve => {
          approvalWait.current = resolve
          setDialog({ type: 'aiContext', preview })
        })
        if (!approved || live.current.token !== token) return false
        body.approvalId = preview.approvalId
      }
      const entry = await api('/assistant', { method: 'POST', body })
      if (live.current.token === token) setAssistantHistory(current => [...current, entry])
      return true
    } catch (error) { notify(error.message, true); return false }
    finally { setAssistantBusy(false) }
  }
  function confirmContext(confirmed) {
    approvalWait.current?.(confirmed)
    approvalWait.current = null
    setDialog(null)
  }
  async function clearAssistant() {
    try {
      await api('/assistant', { method: 'DELETE' })
      setAssistantHistory([])
      notify('Assistant history cleared.')
    } catch (error) { notify(error.message, true) }
  }
  const latestMessage = [...messages].reverse().find(item => !item.deleted && item.text)
  const assistantChat = chat && { ...chat, latestMessage }
  const actions = {
    notify, preferences,
    react: (message, reaction) => messageUpdate(message, { reaction }),
    remove: message => setDialog({ type: 'delete', message }),
    report: message => setDialog({ type: 'report', message }),
    ai: (message, action) => { setAssistantOpen(true); setAssistantIntent({ action, message, chatId: chat.id }) },
    composeAi: prompt => { setAssistantOpen(true); setAssistantIntent({ action: prompt ? 'rewrite' : 'chat', prompt }) },
  }
  if (booting) return <div className="boot-screen"><Brand /><LoaderCircle size={23} className="spin" aria-label="Loading ConnectAI" /></div>
  if (!user) return <AuthScreen initialError={bootError} login={login} retry={bootError ? boot : null} pendingInvite={pendingInvite} />
  const notificationCount = chats.filter(item => !item.prefs.muted).reduce((count, item) => count + item.unread, 0)
  return <>
    <div className={'app-shell ' + (assistantOpen ? 'with-assistant ' : '') + (mobileChat ? 'mobile-chat ' : '')}>
      <TopBar user={user} chat={chat} badge={notificationCount} onSettings={() => setDialog({ type: 'settings' })} onHelp={() => setDialog({ type: 'help' })} onNotifications={() => setDialog({ type: 'notifications' })} onTheme={toggleTheme} themeBusy={themeBusy} />
      <Rail mode={mode} setMode={changeMode} newChat={() => setDialog({ type: 'new' })} toggleAi={() => setAssistantOpen(open => !open)} aiOpen={assistantOpen} openSettings={() => setDialog({ type: 'settings' })} connected={connected} />
      <Sidebar user={user} chats={chats} mode={mode} query={query} setQuery={setQuery} filter={filter} setFilter={setFilter} active={activeId} onSelect={choose} onNew={() => setDialog({ type: 'new' })} openSettings={() => setDialog({ type: 'settings' })} loading={listLoading} error={listError} retry={refreshChats} searchRef={searchRef} onPair={config.demo && user.demo && !user.pairedDemo ? launchPair : null} pairBusy={pairBusy} />
      <Thread key={chat?.id || 'empty'} chat={chat} messages={messages} token={token} user={user} before={history.key === historyKey ? history.before : null} loading={threadLoading} error={historyError} retry={() => fetchHistory()} loadMore={() => fetchHistory({ more: true, cursor: history.before })} search={search} setSearch={setSearch} typing={Object.values(typing).filter(item => item.id === activeId).map(item => item.userId)} composerAction={composerAction} setComposerAction={setComposerAction} actions={actions} mobileChat={mobileChat} onMobileBack={() => setMobileChat(false)} showDetails={() => setDialog({ type: 'details' })} toggleAssistant={() => setAssistantOpen(open => !open)} assistantOpen={assistantOpen} openNew={() => setDialog({ type: 'new' })} onSend={send} onTyping={active => socket.current?.volatile.emit('chat:typing', { active, chatId: activeId })} />
      {assistantOpen && <><button type="button" className="assistant-scrim" aria-label="Close assistant overlay" onClick={() => setAssistantOpen(false)} /><Assistant key={user.id} close={() => setAssistantOpen(false)} chat={assistantChat} history={assistantHistory} loading={assistantLoading} chatLoading={threadLoading} error={assistantError} busy={assistantBusy} configured={config.ai} demo={user.demo} ask={ask} notify={notify} clear={clearAssistant} intent={assistantIntent} clearIntent={() => setAssistantIntent(null)} insertDraft={text => { if (window.innerWidth < 1080) setAssistantOpen(false); if (window.innerWidth < 680) setMobileChat(true); setComposerAction({ type: 'draft', text }) }} /></>}
    </div>
    {dialog?.type === 'new' && <NewChatDialog token={token} close={() => setDialog(null)} notify={notify} onCreate={async body => {
      openConversation(await api('/chats', { method: 'POST', body }))
    }} />}
    {dialog?.type === 'settings' && <SettingsDialog user={user} token={token} close={() => setDialog(null)} onSignOut={signOut} notify={notify} onInvite={async () => {
      const { invite } = await api('/invites', { method: 'POST' })
      setDialog({ type: 'inviteLink', url: makeLink('invite', invite) })
    }} onUpdate={async body => {
      const updated = await api('/profile', { method: 'PATCH', body })
      setSession(current => ({ ...current, user: updated }))
    }} />}
    {dialog?.type === 'help' && <HelpDialog close={() => setDialog(null)} />}
    {dialog?.type === 'notifications' && <NotificationsDialog chats={chats} close={() => setDialog(null)} open={choose} />}
    {dialog?.type === 'details' && chat && <DetailsDialog chat={chat} token={token} user={user} close={() => setDialog(null)} notify={notify} preferences={preferences} updateGroup={async body => {
      const updated = await api(chatPath(chat.id) + '/group', { method: 'PATCH', body })
      if (updated) setChats(current => current.map(item => item.id === updated.id ? updated : item))
      else setDialog(null)
    }} block={async (id, blocked) => {
      try { const updated = await api('/users/' + id + '/block', { method: 'PATCH', body: { blocked } }); setSession(current => ({ ...current, user: updated })); notify(blocked ? 'User blocked.' : 'User unblocked.') }
      catch (error) { notify(error.message, true) }
    }} />}
    {dialog?.type === 'delete' && <Modal title="Delete message?" close={() => setDialog(null)}><p className="confirm-text">Everyone in the conversation will see that this message was deleted.</p><div className="modal-footer"><button className="secondary" onClick={() => setDialog(null)}>Cancel</button><button className="primary danger-button" onClick={() => { messageUpdate(dialog.message, { delete: true }); setDialog(null) }}>Delete message</button></div></Modal>}
    {dialog?.type === 'report' && <ReportDialog close={() => setDialog(null)} notify={notify} submit={body => api(chatPath(dialog.message.chatId) + '/messages/' + dialog.message.id + '/report', { method: 'POST', body })} />}
    {dialog?.type === 'pairLink' && <Modal title="Open the second demo user" close={() => setDialog(null)}><p className="confirm-text">You’re signed in as Alex in this tab. Open Sarah in another tab to exchange live messages.</p><div className="modal-footer"><a className="primary" href={dialog.url} target="_blank" rel="noopener" onClick={() => setDialog(null)}>Open Sarah’s tab</a></div></Modal>}
    {dialog?.type === 'inviteLink' && <Modal title="Chat invite" close={() => setDialog(null)}><p className="confirm-text">Share this link with one person. It expires in 24 hours.</p><input className="share-link" aria-label="Chat invite link" data-autofocus readOnly value={dialog.url} onFocus={event => event.currentTarget.select()} /><div className="modal-footer"><button className="primary" onClick={async () => { try { await navigator.clipboard.writeText(dialog.url); notify('Invite link copied.') } catch { notify('Select and copy the link above.') } }}>Copy link</button></div></Modal>}
    {dialog?.type === 'acceptInvite' && <Modal title="Open chat invite?" close={dismissInvite}><p className="confirm-text">Accept this invite to open a direct conversation with the person who shared it.</p><div className="modal-footer"><button className="secondary" onClick={dismissInvite}>Cancel</button><button className="primary" disabled={inviteBusy} onClick={acceptInvite}>{inviteBusy ? 'Opening…' : 'Accept invite'}</button></div></Modal>}
    {dialog?.type === 'aiContext' && <Modal title="Review AI context" close={() => confirmContext(false)}>
      <p className="confirm-text">{dialog.preview.provider === 'Gemini' ? 'Gemini will receive your request, this context, and up to 10 recent assistant exchanges.' : 'The local demo uses the following context.'}</p>
      <div className="context-review">
        {dialog.preview.conversation && <div><MessagesSquare size={18} /><span><strong>{dialog.preview.conversation}</strong><small>{dialog.preview.messageCount} {dialog.preview.messageCount === 1 ? 'message' : 'messages'}{dialog.preview.extraSelectedMessage && ' and the selected message'}</small></span></div>}
        {dialog.preview.file && <div><FileText size={18} /><span><strong>{dialog.preview.file.name}</strong><small>Document contents</small></span></div>}
      </div>
      <div className="modal-footer"><button className="secondary" onClick={() => confirmContext(false)}>Cancel</button><button className="primary" onClick={() => confirmContext(true)}>{dialog.preview.provider === 'Gemini' ? 'Send to Gemini' : 'Continue'}</button></div>
    </Modal>}
    <Toasts items={toasts} remove={removeToast} />
  </>
}
