import { useEffect, useRef, useState } from 'react'
import { Bell, Camera, Check, ChevronDown, CircleHelp, Link, LoaderCircle, LockKeyhole, LogOut, Search, Shield, UserRound, UserRoundPlus, Users, X } from 'lucide-react'
import { Avatar, Brand, ChatIcon, IconButton, Modal } from './ui.jsx'
import { request, uploadFile } from '../api.js'

export function AuthScreen({ initialError, login, retry, pendingInvite }) {
  const [register, setRegister] = useState(false)
  const [error, setError] = useState(initialError || '')
  const [busy, setBusy] = useState(false)
  async function submit(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try { await login(register ? '/auth/register' : '/auth/login', Object.fromEntries(new FormData(event.currentTarget))) }
    catch (error) { setError(error.message) }
    finally { setBusy(false) }
  }
  return <main className="auth-screen"><Brand /><div className="auth-decoration" /><section className="auth-card">
    <span className="auth-lock"><LockKeyhole size={23} /></span><h1>{register ? 'Create your account' : 'Welcome to ConnectAI'}</h1>
    <p>{pendingInvite ? 'Sign in to open your chat invite.' : 'Sign in to your messages and AI assistant.'}</p>
    <form onSubmit={submit}>
      {register && <label>Display name<input autoComplete="name" name="name" maxLength={60} required /></label>}
      <label>Email<input autoComplete="email" name="email" type="email" required /></label>
      <label>Password<input autoComplete={register ? 'new-password' : 'current-password'} name="password" type="password" minLength={register ? 10 : undefined} required /></label>
      {error && <p role="alert" className="error-text">{error}</p>}
      <button type="submit" className="primary" disabled={busy}>{busy ? <LoaderCircle size={17} className="spin" /> : register ? 'Create account' : 'Sign in'}</button>
    </form>
    <button type="button" className="text-button" disabled={busy} onClick={() => { setRegister(!register); setError('') }}>{register ? 'Already have an account? Sign in' : 'New to ConnectAI? Create an account'}</button>
    {retry && <button type="button" className="secondary" onClick={retry}>Retry connection</button>}
  </section></main>
}

function usePeople(token, query) {
  const [people, setPeople] = useState([])
  const [status, setStatus] = useState('loading')
  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(() => {
      setStatus('loading')
      request('/users?q=' + encodeURIComponent(query), { token, signal: controller.signal }).then(result => { setPeople(result); setStatus('') }).catch(error => { if (error.name !== 'AbortError') setStatus(error.message) })
    }, 150)
    return () => { clearTimeout(timer); controller.abort() }
  }, [token, query])
  return { people, status }
}

export function NewChatDialog({ token, close, onCreate, notify }) {
  const [group, setGroup] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState({})
  const [saving, setSaving] = useState(false)
  const { people, status } = usePeople(token, query)
  async function create(members) {
    setSaving(true)
    try { await onCreate({ type: group ? 'group' : 'direct', members, name, description }); close() }
    catch (error) { notify(error.message, true) }
    finally { setSaving(false) }
  }
  return <Modal title="New conversation" close={close}>
    <div className="dialog-tabs"><button className={!group ? 'chosen' : ''} onClick={() => setGroup(false)}><UserRound size={16} />Direct message</button><button className={group ? 'chosen' : ''} onClick={() => setGroup(true)}><Users size={16} />Group chat</button></div>
    {group && <div className="dialog-fields"><label>Group name<input value={name} onChange={e => setName(e.target.value)} maxLength={70} /></label><label>Description<input value={description} onChange={e => setDescription(e.target.value)} maxLength={180} /></label></div>}
    <label className="search-field dialog-search"><Search size={17} /><input data-autofocus value={query} onChange={e => setQuery(e.target.value)} placeholder="Search people by name" aria-label="Search people" /></label>
    <div className="people-list">{status ? <p>{status === 'loading' ? 'Loading people…' : status}</p> : people.length ? people.map(person => <button className="people-row" key={person.id} type="button" disabled={saving} onClick={() => group ? setChosen(current => {
      const next = { ...current }
      if (next[person.id]) delete next[person.id]; else next[person.id] = person
      return next
    }) : create([person.id])}><Avatar person={person} size={36} status /><span><strong>{person.name}</strong><small>{person.inviteOnly && !group ? 'Invite required for new chats' : person.bio || (person.online ? 'Online' : 'Offline')}</small></span>{group ? <i className={'tick-box ' + (chosen[person.id] ? 'selected' : '')}>{chosen[person.id] && <Check size={13} />}</i> : <UserRoundPlus size={17} />}</button>) : <p>No people found.</p>}</div>
    {group && <div className="modal-footer"><span>{Object.keys(chosen).length} selected</span><button className="primary" disabled={saving || !name.trim() || !Object.keys(chosen).length} onClick={() => create(Object.keys(chosen))}>{saving ? 'Creating…' : 'Create group'}</button></div>}
  </Modal>
}

export function SettingsDialog({ token, user, onUpdate, onSignOut, onInvite, close, notify }) {
  const [name, setName] = useState(user.name)
  const [bio, setBio] = useState(user.bio)
  const [notifications, setNotifications] = useState(user.settings.notifications)
  const [discoverable, setDiscoverable] = useState(user.settings.discoverable)
  const [inviteOnly, setInviteOnly] = useState(user.settings.inviteOnly)
  const [makingInvite, setMakingInvite] = useState(false)
  const [file, setFile] = useState(null)
  const [preview, setPreview] = useState('')
  const [busy, setBusy] = useState(false)
  const input = useRef()
  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => { URL.revokeObjectURL(url); setPreview('') }
  }, [file])
  async function save(event) {
    event.preventDefault()
    setBusy(true)
    try {
      const asset = file && await uploadFile(file, token, 'avatar')
      await onUpdate({ name, bio, notifications, discoverable, inviteOnly, ...(asset && { avatarId: asset.id }) })
      notify('Settings saved.')
      close()
    } catch (error) { notify(error.message, true) } finally { setBusy(false) }
  }
  return <Modal title="Profile & settings" close={close}>
    <form className="settings-form" onSubmit={save}>
      <div className="settings-avatar"><Avatar person={{ ...user, avatar: preview || user.avatar }} size={66} /><button type="button" className="secondary" onClick={() => input.current.click()}><Camera size={16} /> Change photo</button><input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={e => setFile(e.target.files[0] || null)} /></div>
      <label>Display name<input data-autofocus required maxLength={60} value={name} onChange={e => setName(e.target.value)} /></label>
      <label>Bio<input maxLength={140} value={bio} onChange={e => setBio(e.target.value)} /></label>
      <label className="check-line"><input type="checkbox" checked={notifications} onChange={e => setNotifications(e.target.checked)} />Enable message notifications</label>
      {!user.demo && <fieldset className="privacy-settings">
        <legend>Contact privacy</legend>
        <label className="check-line"><input type="checkbox" checked={discoverable} onChange={e => setDiscoverable(e.target.checked)} />Show me in people search</label>
        <label className="check-line"><input type="checkbox" checked={inviteOnly} onChange={e => setInviteOnly(e.target.checked)} />Require an invite for new contacts</label>
        <p>Existing contacts can still message you.</p>
        <button type="button" className="secondary" disabled={makingInvite} onClick={async () => { setMakingInvite(true); try { await onInvite() } catch (error) { notify(error.message, true) } finally { setMakingInvite(false) } }}><Link size={16} />Create chat invite</button>
      </fieldset>}
      {'Notification' in window && notifications && Notification.permission === 'default' && <button type="button" className="secondary" onClick={async () => { const permission = await Notification.requestPermission(); notify(permission === 'granted' ? 'Browser notifications enabled.' : 'Browser notifications are unavailable.') }}>Enable browser notifications</button>}
      <div className="modal-footer"><button type="button" className="text-button" onClick={onSignOut}><LogOut size={16} />{user.pairedDemo ? 'Leave two-user demo' : user.demo ? 'Exit demo / Sign in' : 'Sign out'}</button><button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button></div>
    </form>
  </Modal>
}

export function ReportDialog({ close, submit, notify }) {
  const [sending, setSending] = useState(false)
  return <Modal title="Report message" close={close}>
    <p className="confirm-text">The reported message and your explanation will be available to the workspace operator for review.</p>
    <form className="settings-form" onSubmit={async event => {
      event.preventDefault()
      const fields = Object.fromEntries(new FormData(event.currentTarget))
      setSending(true)
      try { await submit(fields); close(); notify('Report submitted.') }
      catch (error) { notify(error.message, true) }
      finally { setSending(false) }
    }}>
      <label>Reason<span className="select-wrap"><select name="reason" data-autofocus required defaultValue=""><option value="" disabled>Choose a reason</option><option value="spam">Spam or scam</option><option value="harassment">Harassment</option><option value="threat">Threat or safety concern</option><option value="other">Something else</option></select><ChevronDown size={15} /></span></label>
      <label>Details (optional)<textarea name="notes" rows={3} maxLength={500} /></label>
      <div className="modal-footer"><button type="button" className="secondary" onClick={close}>Cancel</button><button type="submit" className="primary" disabled={sending}>{sending ? 'Submitting…' : 'Submit report'}</button></div>
    </form>
  </Modal>
}

export function DetailsDialog({ chat, user, token, close, preferences, updateGroup, block, notify }) {
  const [name, setName] = useState(chat.name)
  const [description, setDescription] = useState(chat.description || '')
  const [add, setAdd] = useState(false)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const { people, status } = usePeople(token, query)
  const admin = chat.adminIds.includes(user.id)
  const peer = chat.members.find(person => person.id !== user.id)
  async function run(data) {
    setBusy(true)
    try { await updateGroup(data); notify('Group updated.') } catch (error) { notify(error.message, true) } finally { setBusy(false) }
  }
  const candidates = people.filter(person => !chat.members.some(member => member.id === person.id))
  return <Modal title="Conversation details" close={close}>
    <div className="details-title"><ChatIcon chat={{ ...chat, peer }} size={54} /><div><h3>{chat.name}</h3><p>{chat.type === 'group' ? chat.description || chat.members.length + ' participants' : peer?.bio || (peer?.online ? 'Online' : 'Offline')}</p></div></div>
    <div className="theme-row"><strong>Chat theme</strong><div>{[['default', 'Default'], ['violet', 'Violet'], ['ocean', 'Ocean'], ['rose', 'Rose'], ['forest', 'Forest']].map(([theme, label]) => <button key={theme} className={'theme-dot ' + theme} aria-label={label + ' chat theme'} title={label} aria-pressed={(chat.prefs.theme || 'default') === theme} onClick={() => preferences({ theme })}>{(chat.prefs.theme || 'default') === theme && <Check size={14} />}</button>)}</div></div>
    {chat.type === 'direct' && peer && <button className="secondary danger" onClick={() => block(peer.id, !user.blocked.includes(peer.id))}><Shield size={16} />{user.blocked.includes(peer.id) ? 'Unblock user' : 'Block user'}</button>}
    {chat.type === 'group' && <>
      <div className="participants-heading"><strong>Members · {chat.members.length}</strong>{admin && <IconButton icon={UserRoundPlus} label="Add group member" onClick={() => setAdd(!add)} />}</div>
      {add && <div className="add-members"><label className="search-field"><Search size={16} /><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Find a person to add" aria-label="Find a person to add" /></label><div className="people-list short">{status ? <p>{status === 'loading' ? 'Loading people…' : status}</p> : candidates.length ? candidates.map(person => <button key={person.id} className="people-row" disabled={busy} onClick={() => run({ participantId: person.id, action: 'add' })}><Avatar person={person} size={30} /><span>{person.name}</span><UserRoundPlus size={17} /></button>) : <p>No other matching people.</p>}</div></div>}
      <div className="people-list details-people">{chat.members.map(person => <div className="people-row" key={person.id}><Avatar person={person} size={33} status /><span><strong>{person.name}{person.id === user.id ? ' (you)' : ''}</strong><small>{chat.adminIds.includes(person.id) ? 'Admin' : 'Member'}</small></span>{admin && person.id !== user.id && <><button className="text-button small" disabled={busy} onClick={() => run({ participantId: person.id, action: chat.adminIds.includes(person.id) ? 'demote' : 'promote' })}>{chat.adminIds.includes(person.id) ? 'Demote' : 'Make admin'}</button><IconButton icon={X} label={'Remove ' + person.name} disabled={busy} onClick={() => run({ participantId: person.id, action: 'remove' })} /></>}</div>)}</div>
      {admin && <form className="group-form" onSubmit={e => { e.preventDefault(); run({ name, description }) }}><label>Group name<input required value={name} maxLength={70} onChange={e => setName(e.target.value)} /></label><label>Description<input value={description} maxLength={180} onChange={e => setDescription(e.target.value)} /></label><button className="primary" disabled={busy || !name.trim()}>Save group details</button></form>}
    </>}
  </Modal>
}

export function HelpDialog({ close }) {
  return <Modal title="Keyboard shortcuts" close={close}><div className="shortcut-list"><span><CircleHelp size={18} />Search conversations</span><kbd>Ctrl / ⌘ + K</kbd><span>Send a message</span><kbd>Enter</kbd><span>Insert a new line</span><kbd>Shift + Enter</kbd><span>Close a dialog</span><kbd>Esc</kbd></div></Modal>
}

export function NotificationsDialog({ chats, close, open }) {
  const unread = chats.filter(chat => chat.unread && !chat.prefs.muted)
  return <Modal title="Notifications" close={close}><div className="people-list notifications">{unread.length ? unread.map(chat => <button key={chat.id} type="button" className="people-row" onClick={() => { open(chat.id, chat.prefs.archived); close() }}><ChatIcon chat={chat} size={37} /><span><strong>{chat.name}</strong><small>{chat.last?.text}</small></span><b className="unread-count">{chat.unread}</b></button>) : <div className="list-empty"><Bell size={23} /><p>You’re all caught up.</p></div>}</div></Modal>
}
