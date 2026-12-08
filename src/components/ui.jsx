import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { CodeXml, Megaphone, Palette, Sparkles, Users, X } from 'lucide-react'
import { API } from '../api.js'

export function Brand() {
  return <div className="brand"><img src="/connectai.svg" alt="" /><span>Connect<span>AI</span></span></div>
}

export function IconButton({ icon: Icon, label, children, className = '', ...props }) {
  return <button type="button" title={label} aria-label={label} {...props} className={'icon-button ' + className}>
    <Icon size={19} strokeWidth={1.75} />{children}
  </button>
}

export function Avatar({ person = {}, size = 40, status = false, className = '' }) {
  const [failed, setFailed] = useState('')
  const name = person.name || 'Former member'
  const initial = name.split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase()
  const src = person.avatar?.startsWith('/api/') ? API + person.avatar : person.avatar
  return <span className={'avatar ' + className} style={{ '--face': size + 'px' }} title={name}>
    <span className="avatar-inner">
      {src && failed !== src ? <img src={src} alt="" onError={() => setFailed(src)} /> : <span>{initial}</span>}
    </span>
    {status && person.online && <i className="online-dot" title="Online" />}
  </span>
}

const groupIcons = { design: Palette, marketing: Megaphone, engineering: CodeXml, group: Users }

export function ChatIcon({ chat, size = 44 }) {
  if (chat.type !== 'group') return <Avatar person={{ name: chat.name, avatar: chat.avatar, online: chat.peer?.online }} size={size} status />
  const Icon = groupIcons[chat.icon] || Users
  return <span className={'group-icon ' + (chat.icon || 'group')} style={{ '--face': size + 'px' }}><Icon size={size * 0.48} strokeWidth={1.85} /></span>
}

export const AiMark = ({ className = '' }) => <span className={'ai-mark ' + className}><Sparkles size={19} strokeWidth={1.7} /></span>

export function Menu({ children, close, className = '' }) {
  const ref = useRef()
  useEffect(() => {
    function outside(event) {
      if (!ref.current?.contains(event.target) && !event.target.closest('[data-menu-trigger]')) close()
    }
    function escape(event) { if (event.key === 'Escape') close() }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [close])
  return <motion.div ref={ref} initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.12 }} className={'menu ' + className}>{children}</motion.div>
}

export function MenuItem({ icon: Icon, children, danger, ...props }) {
  return <button type="button" className={'menu-item ' + (danger ? 'danger' : '')} {...props}>{Icon && <Icon size={16} strokeWidth={1.8} />}<span>{children}</span></button>
}

export function Modal({ title, children, close }) {
  const panel = useRef()
  const onClose = useRef(close)
  onClose.current = close
  useEffect(() => {
    const previous = document.activeElement
    const focusable = () => Array.from(panel.current?.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]') || []).filter(node => node.type !== 'hidden' && node.tabIndex !== -1 && node.getClientRects().length)
    const focusFrame = requestAnimationFrame(() => (panel.current?.querySelector('[data-autofocus]') || focusable()[0])?.focus())
    const keyboard = event => {
      if (event.key === 'Escape') onClose.current()
      if (event.key === 'Tab') {
        const all = focusable()
        if (!all.length) { event.preventDefault(); return }
        if (event.shiftKey && document.activeElement === all[0]) { event.preventDefault(); all.at(-1).focus() }
        if (!event.shiftKey && document.activeElement === all.at(-1)) { event.preventDefault(); all[0].focus() }
      }
    }
    document.addEventListener('keydown', keyboard)
    return () => { cancelAnimationFrame(focusFrame); document.removeEventListener('keydown', keyboard); previous?.focus() }
  }, [])
  return createPortal(<motion.div className="modal-shade" initial={{ opacity: 0 }} animate={{ opacity: 1 }} onMouseDown={e => { if (e.target === e.currentTarget) close() }}>
    <motion.section ref={panel} initial={{ opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} className="modal-card" role="dialog" aria-modal="true" aria-label={title}>
      <header><h2>{title}</h2><IconButton icon={X} label="Close dialog" onClick={close} /></header>
      {children}
    </motion.section>
  </motion.div>, document.body)
}

export function Toasts({ items, remove }) {
  return <aside className="toasts" aria-live="polite"><AnimatePresence>{items.map(item => <motion.div key={item.id} className={'toast ' + (item.error ? 'toast-error' : '')} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: 15 }}>
    <span>{item.text}</span><IconButton icon={X} label="Dismiss notification" onClick={() => remove(item.id)} />
  </motion.div>)}</AnimatePresence></aside>
}
