import { Archive, Bell, ChevronDown, ChevronRight, CircleHelp, Command, MessageCircle, Moon, Pin, Plus, Search, Settings2, Sparkles, Sun, Users, X } from 'lucide-react'
import { Avatar, Brand, ChatIcon, IconButton } from './ui.jsx'
import { shortDate } from '../api.js'

export function TopBar({ user, chat, onSettings, onHelp, onNotifications, onTheme, themeBusy, badge }) {
  const dark = user.settings.theme === 'dark'
  return <header className="top-bar">
    <Brand />
    <div className="breadcrumbs"><span>Workspace</span><ChevronRight size={13} /><span>Messages</span>{chat && <><ChevronRight size={13} /><strong>{chat.name}</strong></>}</div>
    <div className="top-actions">
      <IconButton icon={CircleHelp} label="Keyboard shortcuts" className="desktop-help" onClick={onHelp} />
      <IconButton icon={dark ? Sun : Moon} label={dark ? 'Switch to light mode' : 'Switch to dark mode'} className="theme-switch" onClick={onTheme} disabled={themeBusy} />
      <IconButton icon={Bell} label="Notifications" onClick={onNotifications}>{badge > 0 && <i className="notification-dot" />}</IconButton>
      <span className="top-divider" />
      <button className="header-avatar" aria-label="Profile settings" title="Profile settings" onClick={onSettings}><Avatar person={user} size={33} /><ChevronDown size={13} /></button>
    </div>
  </header>
}

export function Rail({ mode, setMode, newChat, toggleAi, aiOpen, openSettings, connected }) {
  return <nav className="rail" aria-label="Workspace navigation">
    <div className="rail-top">
      <IconButton icon={MessageCircle} label="Messages" className={mode === 'messages' ? 'rail-active' : ''} onClick={() => setMode('messages')} />
      <IconButton icon={Users} label="Find people" onClick={newChat} />
      <IconButton icon={Archive} label="Archived conversations" className={mode === 'archive' ? 'rail-active' : ''} onClick={() => setMode('archive')} />
      <div className="rail-divider" />
      <IconButton icon={Sparkles} label={aiOpen ? 'Hide AI assistant' : 'Show AI assistant'} className="rail-ai" aria-pressed={aiOpen} onClick={toggleAi} />
    </div>
    <div className="rail-bottom">
      <IconButton icon={Settings2} label="Settings" onClick={openSettings} />
      <span className={'connection ' + (connected ? 'connected' : '')} role="status" title={connected ? 'Connected in real time' : 'Reconnecting'} aria-label={connected ? 'Connected in real time' : 'Reconnecting'} />
    </div>
  </nav>
}

export function Sidebar({ user, chats, mode, query, setQuery, filter, setFilter, active, onSelect, onNew, openSettings, loading, error, retry, searchRef, onPair, pairBusy }) {
  const archived = mode === 'archive'
  const inMode = chats.filter(chat => Boolean(chat.prefs.archived) === archived)
  const visible = inMode.filter(chat => {
    if (query && ![chat.name, chat.last?.text].some(text => text?.toLowerCase().includes(query.toLowerCase().trim()))) return false
    if (filter === 'Unread') return chat.unread > 0
    if (filter === 'Groups') return chat.type === 'group'
    return true
  })
  const pinned = visible.filter(chat => chat.prefs.pinned)
  const ordinary = visible.filter(chat => !chat.prefs.pinned)
  const count = inMode.reduce((sum, chat) => sum + chat.unread, 0)

  function renderList(items) {
    return items.map(chat => {
      const peer = chat.members.find(person => person.id !== user.id)
      const author = chat.members.find(person => person.id === chat.last?.authorId)
      let preview = chat.last?.text
      if (preview && chat.last.authorId === user.id) preview = 'You: ' + preview
      else if (preview && chat.type === 'group' && author) {
        const prefix = author.name.split(' ')[0] + ': '
        if (!preview.startsWith(prefix)) preview = prefix + preview
      }
      return <button key={chat.id} type="button" className={'chat-row ' + (chat.id === active ? 'selected' : '')} aria-current={chat.id === active ? 'true' : undefined} onClick={() => onSelect(chat.id)}>
        <ChatIcon chat={{ ...chat, peer }} size={43} />
        <span className="chat-overview"><span className="chat-line"><strong>{chat.name}</strong><time>{shortDate(chat.last?.createdAt)}</time></span><span className="chat-line last-line"><span>{preview || 'Start the conversation'}</span>{chat.unread > 0 && <b className="unread-count">{chat.unread > 99 ? '99+' : chat.unread}</b>}</span></span>
      </button>
    })
  }

  return <aside className="sidebar" aria-label={archived ? 'Archived conversations' : 'Chat list'}>
    <div className="sidebar-top">
      <div className="sidebar-heading"><div><h1>{archived ? 'Archived' : 'Messages'}</h1>{!archived && count > 0 && <span className="total-unread">{count}</span>}</div><IconButton icon={Plus} label="New conversation" className="new-chat" onClick={onNew} /></div>
      <label className="search-field"><Search size={17} /><input ref={searchRef} value={query} onChange={e => setQuery(e.target.value)} placeholder="Search conversations" aria-label="Search conversations" />{query ? <IconButton icon={X} label="Clear search" onClick={() => setQuery('')} /> : <kbd><Command size={10} /> K</kbd>}</label>
      <div className="chat-filters" aria-label="Filter conversations">{['All', 'Unread', 'Groups'].map(tab => <button key={tab} type="button" className={filter === tab ? 'chosen' : ''} aria-pressed={filter === tab} onClick={() => setFilter(tab)}>{tab}</button>)}</div>
    </div>
    <div className="sidebar-list">
      {loading ? <div className="sidebar-loading">{Array.from({ length: 5 }, (_, index) => <div key={index}><i /><span /></div>)}</div>
        : error ? <div className="list-empty"><p>{error}</p><button className="secondary" onClick={retry}>Retry</button></div>
        : <>
          {pinned.length > 0 && <><h2 className="list-label"><Pin size={12} /> Pinned</h2>{renderList(pinned)}</>}
          {ordinary.length > 0 && <>{pinned.length > 0 && <h2 className="list-label">Recent</h2>}{renderList(ordinary)}</>}
          {!visible.length && <div className="list-empty"><MessageCircle size={25} /><p>{query ? 'No matching conversations.' : archived ? 'No archived conversations.' : filter === 'Unread' ? 'You’re all caught up.' : filter === 'Groups' ? 'No group conversations yet.' : 'Start a conversation with someone.'}</p>{!query && !archived && filter === 'All' && <button className="secondary" onClick={onNew}>New conversation</button>}</div>}
        </>}
    </div>
    {onPair && <button className="pair-demo" type="button" onClick={onPair} disabled={pairBusy}><Users size={17} />{pairBusy ? 'Opening demo…' : 'Try with two users'}</button>}
    <button type="button" className="sidebar-profile" onClick={openSettings}>
      <Avatar person={{ ...user, online: true }} size={36} status /><span><strong>{user.name}</strong><small>{user.pairedDemo ? 'Two-user demo' : user.demo ? 'Demo workspace' : 'My workspace'}</small></span><Settings2 size={16} />
    </button>
  </aside>
}
