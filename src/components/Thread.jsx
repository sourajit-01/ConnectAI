import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { Archive, ArrowLeft, Bell, BellOff, Check, CheckCheck, Download, Ellipsis, FileText, Flag, Info, Languages, LoaderCircle, Mic, Palette, Paperclip, Pencil, Pin, Reply, Search, Send, SmilePlus, Sparkles, Square, Trash2, WandSparkles, X } from 'lucide-react'
import { Avatar, ChatIcon, IconButton, Menu, MenuItem } from './ui.jsx'
import { clock, dayLabel, prettySize, request } from '../api.js'

export const emojiList = ['👍', '❤️', '😂', '🙌', '✨', '👀', '🎉', '🔥', '😊', '🚀', '👋', '✅']

function Attachment({ file, token, notify }) {
  const [preview, setPreview] = useState('')
  const [loadError, setLoadError] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const image = file.mime.startsWith('image/')
  const audio = file.mime.startsWith('audio/')
  useEffect(() => {
    if (!image && !audio) return
    const controller = new AbortController()
    let url
    request('/media/' + file.id, { token, raw: true, signal: controller.signal }).then(blob => {
      url = URL.createObjectURL(blob)
      setPreview(url)
    }).catch(error => { if (error.name !== 'AbortError') setLoadError(true) })
    return () => { controller.abort(); if (url) URL.revokeObjectURL(url) }
  }, [file.id, token, image, audio])
  async function download() {
    setDownloading(true)
    try {
      const blob = await request('/media/' + file.id + '?download=1', { token, raw: true })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = file.name
      anchor.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (error) { notify(error.message, true) } finally { setDownloading(false) }
  }
  return <div className="attachment">
    {image && preview && <a href={preview} target="_blank" rel="noreferrer"><img className="message-image" src={preview} alt={file.name} /></a>}
    {audio && preview && <audio src={preview} controls preload="metadata" />}
    <div className="file-line"><span className="file-icon"><FileText size={20} strokeWidth={1.65} /></span><span className="file-name"><strong>{file.name}</strong><small>{file.mime === 'application/pdf' ? 'PDF document · ' : audio ? 'Audio · ' : image ? 'Image · ' : ''}{prettySize(file.bytes)}{loadError ? ' · Preview unavailable' : ''}</small></span><IconButton icon={downloading ? LoaderCircle : Download} label={'Download ' + file.name} onClick={download} disabled={downloading} /></div>
  </div>
}

function EmojiPicker({ onSelect }) {
  return <div className="emoji-picker">{emojiList.map(emoji => <button type="button" key={emoji} onClick={() => onSelect(emoji)}>{emoji}</button>)}</div>
}

function ChatMessage({ message, own, person, replies, members, token, actions, grouped, receipts }) {
  const [menu, setMenu] = useState('')
  const reaction = emoji => { actions.react(message, emoji); setMenu('') }
  const choose = (fn, ...args) => { fn(message, ...args); setMenu('') }
  return <article data-message={message.id} title={grouped ? clock(message.createdAt) : undefined} className={'message-row ' + (own ? 'own ' : '') + (grouped ? 'grouped ' : '') + (message.deleted ? 'deleted' : '')}>
    {!own && (grouped ? <span className="avatar-spacer" /> : <Avatar person={person} size={34} />)}
    <div className="message-body">
      {!grouped || own || message.edited ? <div className="message-meta">{!own && !grouped && <strong>{person.name}</strong>}<time dateTime={message.createdAt}>{clock(message.createdAt)}</time>{own && (receipts ? <CheckCheck size={15} className="read-check" aria-label="Read" /> : <Check size={14} aria-label="Sent" />)}{message.edited && <small>Edited</small>}</div> : <time className="sr-only" dateTime={message.createdAt}>{clock(message.createdAt)}</time>}
      <div className="bubble-wrap">
        {(message.text || message.deleted || message.reply) && <div className="message-bubble">
          {message.reply && <button type="button" className="quoted-message" onClick={() => actions.jump(message.reply.id)}><strong>{replies[message.reply.authorId]?.name || 'Former member'}</strong><span>{message.reply.text}</span></button>}
          {message.deleted ? <em>This message was deleted.</em> : message.text}
        </div>}
        {message.attachment && <Attachment file={message.attachment} token={token} notify={actions.notify} />}
        {!message.deleted && <div className={'message-tools ' + (menu ? 'open' : '')}>
          <IconButton icon={SmilePlus} label="Add reaction" data-menu-trigger onClick={() => setMenu(menu === 'emoji' ? '' : 'emoji')} />
          <IconButton icon={Reply} label="Reply to message" onClick={() => actions.reply(message)} />
          <IconButton icon={Ellipsis} label="Message actions" data-menu-trigger onClick={() => setMenu(menu === 'more' ? '' : 'more')} />
          {menu && <Menu close={() => setMenu('')} className="message-menu">
            {menu === 'emoji' ? <EmojiPicker onSelect={reaction} /> : <>
              <MenuItem icon={SmilePlus} onClick={() => setMenu('emoji')}>Add reaction</MenuItem>
              <MenuItem icon={Reply} onClick={() => choose(actions.reply)}>Reply</MenuItem>
              <MenuItem icon={Sparkles} onClick={() => choose(actions.ai, 'reply')}>Draft a reply with AI</MenuItem>
              {message.text && <><MenuItem icon={WandSparkles} onClick={() => choose(actions.ai, 'rewrite')}>Rewrite professionally</MenuItem><MenuItem icon={Languages} onClick={() => choose(actions.ai, 'translate')}>Translate message</MenuItem></>}
              {message.attachment && ['text/plain', 'application/pdf'].includes(message.attachment.mime) && <MenuItem icon={FileText} onClick={() => choose(actions.ai, 'document')}>Explain document</MenuItem>}
              {own && message.text && <MenuItem icon={Pencil} onClick={() => choose(actions.edit)}>Edit message</MenuItem>}
              {own && <MenuItem icon={Trash2} danger onClick={() => choose(actions.remove)}>Delete message</MenuItem>}
              {!own && <MenuItem icon={Flag} danger onClick={() => choose(actions.report)}>Report message</MenuItem>}
            </>}
          </Menu>}
        </div>}
      </div>
      {Object.values(message.reactions).some(ids => ids.length) && <div className="reactions">{Object.entries(message.reactions).filter(([, ids]) => ids.length).map(([emoji, ids]) => <button type="button" key={emoji} aria-label={emoji + ' reaction, ' + ids.length} aria-pressed={ids.includes(actions.userId)} title={ids.map(id => members[id]?.name || 'Former member').join(', ')} className={ids.includes(actions.userId) ? 'reacted' : ''} onClick={() => reaction(emoji)}>{emoji}<span>{ids.length}</span></button>)}</div>}
    </div>
  </article>
}

export function Composer({ onSend, onTyping, onAi, action, clearAction, people, notify }) {
  const [text, setText] = useState('')
  const [file, setFile] = useState(null)
  const [emoji, setEmoji] = useState(false)
  const [busy, setBusy] = useState(false)
  const [recording, setRecording] = useState(false)
  const fileInput = useRef()
  const textInput = useRef()
  const recorder = useRef()
  const lastTyped = useRef(0)
  useEffect(() => {
    if (action?.type === 'edit') { setText(action.message.text); setFile(null) }
    if (action?.type === 'draft') setText(action.text.slice(0, 4000))
    if (action) textInput.current?.focus()
  }, [action])
  useEffect(() => () => {
    if (recorder.current && recorder.current.state !== 'inactive') {
      recorder.current.onstop = null
      recorder.current.stop()
      recorder.current.stream.getTracks().forEach(track => track.stop())
    }
  }, [])
  function changeText(value) {
    setText(value)
    if (Date.now() - lastTyped.current > 1100) {
      lastTyped.current = Date.now()
      onTyping(Boolean(value.trim()))
    }
  }
  async function send() {
    if (busy || (!text.trim() && !file)) return
    setBusy(true)
    try {
      await onSend(text.trim(), file, action?.type === 'draft' ? null : action)
      setText('')
      setFile(null)
      clearAction()
      onTyping(false)
      textInput.current?.focus()
    } catch (error) { notify(error.message, true) } finally { setBusy(false) }
  }
  async function mic() {
    if (recording) return recorder.current?.stop()
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const chunks = []
      let voice
      try { voice = new MediaRecorder(stream) } catch (error) { stream.getTracks().forEach(track => track.stop()); throw error }
      voice.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
      voice.onstop = () => {
        stream.getTracks().forEach(track => track.stop())
        setRecording(false)
        const mime = voice.mimeType || 'audio/webm'
        const suffix = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'webm'
        const recording = new File(chunks, 'Voice message.' + suffix, { type: mime })
        if (recording.size) setFile(recording)
      }
      voice.start()
      recorder.current = voice
      setRecording(true)
    } catch { notify('Microphone access is unavailable. You can attach an audio file instead.', true) }
  }
  return <div className="composer-area">
    <form className="composer" onSubmit={e => { e.preventDefault(); send() }}>
      {action?.message && <div className="composer-context"><span><strong>{action.type === 'edit' ? 'Editing message' : 'Replying to ' + (people[action.message.authorId]?.name || 'message')}</strong><small>{action.message.text || action.message.attachment?.name}</small></span><IconButton icon={X} label="Cancel message action" onClick={() => { if (action.type === 'edit') setText(''); clearAction() }} /></div>}
      {file && <div className="composer-context"><Paperclip size={15} /><span><strong>{file.name}</strong><small>{prettySize(file.size)}</small></span><IconButton icon={X} label="Remove attachment" onClick={() => setFile(null)} /></div>}
      <div className="composer-main">
        <IconButton icon={Paperclip} label="Attach a file" onClick={() => fileInput.current.click()} disabled={action?.type === 'edit' || busy} />
        <input ref={fileInput} type="file" hidden accept="image/png,image/jpeg,image/gif,image/webp,application/pdf,.txt,.csv,.md,audio/*,.webm,.m4a" onChange={e => { if (e.target.files[0]) setFile(e.target.files[0]); e.target.value = '' }} />
        <textarea ref={textInput} aria-label="Message" placeholder={recording ? 'Recording voice message…' : 'Type a message…'} rows={1} value={text} maxLength={4000} onChange={e => changeText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
        <div className="composer-actions">
          <IconButton icon={Sparkles} label="Write with AI" className="write-ai" onClick={() => onAi(text)} />
          <div className="menu-anchor"><IconButton icon={SmilePlus} label="Insert emoji" data-menu-trigger onClick={() => setEmoji(!emoji)} />{emoji && <Menu className="composer-menu" close={() => setEmoji(false)}><EmojiPicker onSelect={item => { changeText(text + item); setEmoji(false); textInput.current?.focus() }} /></Menu>}</div>
          <IconButton icon={recording ? Square : Mic} label={recording ? 'Stop recording' : 'Record voice message'} className={recording ? 'recording' : ''} onClick={mic} disabled={action?.type === 'edit' || busy} />
          <span className="composer-divider" />
          <button className="send-button" type="submit" aria-label={action?.type === 'edit' ? 'Save edit' : 'Send message'} title={action?.type === 'edit' ? 'Save edit' : 'Send message'} disabled={busy}>{busy ? <LoaderCircle size={18} className="spin" /> : <Send size={17} strokeWidth={2.1} />}</button>
        </div>
      </div>
    </form>
    <div className="composer-footer"><span>{recording && <><i />Recording voice message</>}</span><span><kbd>Shift</kbd> + <kbd>Enter</kbd> for a new line</span></div>
  </div>
}

export default function Thread({ chat, messages, token, user, before, loading, error, retry, loadMore, search, setSearch, typing, composerAction, setComposerAction, actions, mobileChat, onMobileBack, showDetails, toggleAssistant, openNew, onSend, onTyping, assistantOpen }) {
  const [menu, setMenu] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const scroll = useRef()
  const searchBox = useRef()
  const keepPosition = useRef(null)
  const lastId = useRef(null)
  const people = Object.fromEntries([...(chat?.members || []), user].map(person => [person.id, person]))
  const peer = chat?.members.find(person => person.id !== user.id)
  useEffect(() => {
    if (mobileChat && window.innerWidth < 680 && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [mobileChat])
  useEffect(() => {
    const element = scroll.current
    if (!element || !element.clientHeight || loading) return
    if (keepPosition.current !== null) {
      element.scrollTop = element.scrollHeight - keepPosition.current
      keepPosition.current = null
    } else if (messages.at(-1)?.id !== lastId.current) {
      if (element.scrollHeight - element.scrollTop - element.clientHeight < 200 || lastId.current === null || messages.at(-1)?.authorId === user.id) element.scrollTop = element.scrollHeight
    }
    lastId.current = messages.at(-1)?.id || null
  }, [messages, loading, mobileChat, user.id])
  function more() {
    if (scroll.current) keepPosition.current = scroll.current.scrollHeight - scroll.current.scrollTop
    loadMore()
  }
  function jump(id) {
    const node = scroll.current?.querySelector('[data-message="' + CSS.escape(id) + '"]')
    if (!node) return actions.notify('Load earlier messages to find the original.')
    node.scrollIntoView({ behavior: 'smooth', block: 'center' })
    node.classList.add('highlighted')
    setTimeout(() => node.classList.remove('highlighted'), 1600)
  }
  if (!chat) return <main className="thread empty-thread"><div className="thread-empty"><div><Send size={32} /></div><h2>Your conversations start here</h2><p>Choose a conversation or start a new one.</p><button className="primary" type="button" onClick={openNew}>New conversation</button></div></main>
  const typingNames = typing.map(id => people[id]?.name.split(' ')[0]).filter(Boolean)
  return <main className="thread" data-chat-theme={chat.prefs.theme || 'default'}>
    <header className="thread-header">
      <IconButton icon={ArrowLeft} label="Back to messages" className="mobile-back" onClick={onMobileBack} />
      <button className="thread-title" onClick={showDetails}><ChatIcon chat={{ ...chat, peer }} size={44} /><span><strong>{chat.name}</strong><small>{chat.type === 'group' ? <>{chat.members.length} members<i />{chat.members.some(person => person.id !== user.id && person.online) ? chat.members.filter(person => person.online && person.id !== user.id).length + ' online' : 'Private group'}</> : <><i className={peer?.online ? 'status-online' : ''} />{peer?.online ? 'Online' : 'Offline'}</>}</small></span></button>
      <div className="thread-actions">
        <IconButton icon={Search} label="Search messages" onClick={() => { setSearchOpen(!searchOpen); if (searchOpen) setSearch(''); else setTimeout(() => searchBox.current?.focus(), 0) }} aria-pressed={searchOpen} />
        <IconButton icon={Info} label="Conversation details" onClick={showDetails} />
        <IconButton icon={Sparkles} label={assistantOpen ? 'Hide assistant' : 'Open assistant'} onClick={toggleAssistant} className="thread-ai" />
        <div className="menu-anchor"><IconButton icon={Ellipsis} label="Conversation actions" data-menu-trigger onClick={() => setMenu(!menu)} />{menu && <Menu close={() => setMenu(false)}>
          <MenuItem icon={Pin} onClick={() => { actions.preferences({ pinned: !chat.prefs.pinned }); setMenu(false) }}>{chat.prefs.pinned ? 'Unpin conversation' : 'Pin conversation'}</MenuItem>
          <MenuItem icon={Archive} onClick={() => { actions.preferences({ archived: !chat.prefs.archived }); setMenu(false) }}>{chat.prefs.archived ? 'Move to inbox' : 'Archive conversation'}</MenuItem>
          <MenuItem icon={chat.prefs.muted ? Bell : BellOff} onClick={() => { actions.preferences({ muted: !chat.prefs.muted }); setMenu(false) }}>{chat.prefs.muted ? 'Unmute notifications' : 'Mute notifications'}</MenuItem>
          <MenuItem icon={Palette} onClick={() => { showDetails(); setMenu(false) }}>Chat theme</MenuItem>
        </Menu>}</div>
      </div>
    </header>
    {searchOpen && <div className="thread-search"><Search size={16} /><input ref={searchBox} value={search} onChange={e => setSearch(e.target.value)} placeholder="Search in this conversation" aria-label="Search in this conversation" /><IconButton icon={X} label="Close message search" onClick={() => { setSearch(''); setSearchOpen(false) }} /></div>}
    <div className="thread-scroll" ref={scroll} aria-label="Conversation messages">
      {loading ? <div className="thread-status"><LoaderCircle className="spin" size={23} />Loading messages…</div>
        : error ? <div className="thread-status">{error}<button className="secondary" onClick={retry}>Retry</button></div>
        : !messages.length ? <div className="thread-status"><SmilePlus size={25} />{search ? 'No matching messages.' : 'Say hello to start the conversation.'}</div>
        : <>
          {before && <button type="button" className="load-more" onClick={more}>Load older messages</button>}
          {messages.map((item, index) => {
            const previous = messages[index - 1]
            const dividing = !previous || new Date(item.createdAt).toDateString() !== new Date(previous.createdAt).toDateString()
            const grouped = !dividing && previous.authorId === item.authorId && +new Date(item.createdAt) - +new Date(previous.createdAt) < 120_000
            const receipts = Object.entries(chat.reads).some(([id, read]) => id !== user.id && +new Date(read) >= +new Date(item.createdAt))
            return <div key={item.id}>
              {dividing && <div className="date-divider"><span>{dayLabel(item.createdAt)}</span></div>}
              <ChatMessage message={item} own={item.authorId === user.id} person={people[item.authorId] || { name: 'Former member' }} replies={people} members={people} grouped={grouped} receipts={receipts} token={token} actions={{ ...actions, jump, reply: message => setComposerAction({ type: 'reply', message }), edit: message => setComposerAction({ type: 'edit', message }), userId: user.id }} />
            </div>
          })}
        </>}
    </div>
    {typingNames.length > 0 && <motion.div className="typing-indicator" initial={{ opacity: 0 }} animate={{ opacity: 1 }}><span><i /><i /><i /></span>{typingNames.join(', ')} {typingNames.length === 1 ? 'is' : 'are'} typing</motion.div>}
    <Composer onSend={onSend} onTyping={onTyping} onAi={actions.composeAi} action={composerAction} clearAction={() => setComposerAction(null)} people={people} notify={actions.notify} />
  </main>
}
