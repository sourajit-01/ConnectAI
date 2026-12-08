import { useEffect, useRef, useState } from 'react'
import { motion } from 'framer-motion'
import { ArrowUp, ChevronRight, Circle, Clipboard, FileText, History, Languages, LoaderCircle, MessageSquareText, Paperclip, Sparkles, WandSparkles, X } from 'lucide-react'
import { AiMark, IconButton, Menu, MenuItem } from './ui.jsx'

function Answer({ value }) {
  return <div className="assistant-answer">{value.split('\n').map((line, index) => {
    const parts = line.replace(/^#{1,6}\s+/, '').split(/(\*\*[^*]+\*\*)/g)
    if (!line.trim()) return <div className="answer-gap" key={index} />
    return <p key={index}>{parts.map((part, partIndex) => part.startsWith('**') && part.endsWith('**') ? <strong key={partIndex}>{part.slice(2, -2)}</strong> : part)}</p>
  })}</div>
}

export default function Assistant({ close, chat, history, loading, chatLoading, error, busy, configured, demo, ask, notify, clear, intent, clearIntent, insertDraft }) {
  const [prompt, setPrompt] = useState('')
  const [context, setContext] = useState(false)
  const [file, setFile] = useState(null)
  const [tools, setTools] = useState(false)
  const [options, setOptions] = useState(false)
  const input = useRef()
  const attach = useRef()
  const scroll = useRef()
  const labels = { translate: 'Translate message', rewrite: 'Rewrite professionally', reply: 'Draft a reply', document: 'Explain document', chat: 'Write with AI' }
  useEffect(() => {
    if (intent) { setPrompt(intent.prompt || ''); input.current?.focus() }
  }, [intent])
  useEffect(() => {
    if (scroll.current && (history.length || busy)) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [history, busy])

  async function send(action = intent?.action || (file ? 'document' : 'chat'), message = intent?.message, scope = intent?.chatId || (context ? chat?.id : undefined), draft = prompt) {
    if (busy) return
    const ok = await ask({ action, messageId: message?.id, chatId: scope, prompt: draft.trim(), file })
    if (ok) { setPrompt(''); setFile(null); clearIntent() }
  }
  async function copy(answer) {
    try { await navigator.clipboard.writeText(answer); notify('Copied to clipboard.') } catch { notify('Clipboard access is unavailable.', true) }
  }
  const suggestions = [
    { icon: FileText, color: 'violet', title: 'Summarize chat', detail: 'Catch up on the conversation', run: () => chat ? send('summary', null, chat.id, '') : notify('Open a conversation to summarize.', true) },
    { icon: MessageSquareText, color: 'blue', title: 'Draft a reply', detail: 'Find the right words', disabled: chatLoading, run: () => {
      if (chat?.latestMessage && chat.latestMessage.text) send('reply', chat.latestMessage, chat.id, '')
      else { setPrompt('Help me draft a reply about '); input.current?.focus() }
    } },
    { icon: Languages, color: 'pink', title: 'Translate text', detail: 'Chat across languages', run: () => { setPrompt('Translate into Spanish: '); input.current?.focus() } },
  ]
  return <aside className="assistant" aria-label="AI assistant">
    <header className="assistant-header"><AiMark /><div><h2>AI Assistant</h2><small><i />{configured ? 'Powered by Gemini' : demo ? 'Demo mode' : 'Setup required'}</small></div>
      <div className="assistant-header-actions"><div className="menu-anchor"><IconButton icon={History} label="Assistant history options" data-menu-trigger onClick={() => setOptions(!options)} />{options && <Menu close={() => setOptions(false)}><MenuItem icon={History} onClick={() => { setOptions(false); scroll.current?.scrollTo({ top: 0, behavior: 'smooth' }) }}>View conversation history</MenuItem><MenuItem icon={X} danger onClick={() => { setOptions(false); clear() }}>Clear assistant history</MenuItem></Menu>}</div><IconButton icon={X} label="Close assistant" onClick={close} /></div>
    </header>
    <div className="assistant-scroll" ref={scroll}>
      {history.length === 0 ? <>
        <div className="assistant-hero">
          <div className="hero-visual" aria-hidden="true"><div className="hero-grid" /><div className="orbit orbit-a" /><div className="orbit orbit-b" /><div className="orbit orbit-c" /><div className="hero-gem"><Sparkles size={31} strokeWidth={1.7} /></div><span className="star star-a">✦</span><span className="star star-b">✧</span><span className="star star-c">✦</span><span className="star star-d">✦</span><span className="star star-e">·</span></div>
          <h3>How can I help?</h3>
          <p>Catch up, find the right words, or ask me anything.</p>
        </div>
        <h3 className="suggested-heading">Suggested actions</h3>
        <div className="suggestions">{suggestions.map(({ icon: Icon, color, title, detail, run, disabled }) => <button key={title} type="button" onClick={run} disabled={busy || disabled}><span className={'suggestion-icon ' + color}><Icon size={18} strokeWidth={1.75} /></span><span><strong>{title}</strong><small>{detail}</small></span><ChevronRight size={15} /></button>)}</div>
        {loading && <p className="assistant-system"><LoaderCircle size={14} className="spin" /> Loading assistant history…</p>}
        {error && <p className="assistant-system error-text">{error}</p>}
      </> : <div className="assistant-history">{history.map(item => <section key={item.id} className="assistant-exchange"><div className="ai-prompt">{item.prompt}</div><div className="assistant-response"><div className="ai-response-top"><AiMark /><strong>ConnectAI</strong><span>{item.source}</span></div><Answer value={item.answer} /><div className="answer-actions"><IconButton icon={Clipboard} label="Copy answer" onClick={() => copy(item.answer)} />{chat && ['reply', 'rewrite', 'translate'].includes(item.action) && <button type="button" className="text-button small" onClick={() => insertDraft(item.answer)}>Use as draft</button>}</div></div></section>)}</div>}
      {busy && <motion.div className="assistant-system" initial={{ opacity: 0 }} animate={{ opacity: 1 }}><LoaderCircle size={16} className="spin" />Preparing your response…</motion.div>}
    </div>
    <div className="assistant-bottom">
      {chat && <button type="button" className={'context-toggle ' + (context ? 'context-active' : '')} aria-pressed={context} onClick={() => setContext(!context)}><Circle size={9} />{context ? 'Using context from ' : 'Use context from '}{chat.name}</button>}
      <form className="assistant-composer" onSubmit={e => { e.preventDefault(); if (prompt.trim() || file || (intent && intent.action !== 'translate' && intent.action !== 'chat')) send() }}>
        {(intent || file) && <div className="assistant-intent"><span>{file ? file.name : labels[intent.action] || 'Assistant task'}</span><IconButton icon={X} label="Clear assistant action" onClick={() => { clearIntent(); setFile(null); setPrompt('') }} /></div>}
        <textarea ref={input} rows={2} value={prompt} onChange={e => setPrompt(e.target.value)} maxLength={1500} aria-label="Ask ConnectAI" placeholder={intent?.action === 'translate' ? 'Which language?' : 'Ask ConnectAI anything…'} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form.requestSubmit() } }} />
        <div className="ai-composer-actions">
          <div className="menu-anchor"><IconButton icon={WandSparkles} label="Writing tools" data-menu-trigger onClick={() => setTools(!tools)} />{tools && <Menu close={() => setTools(false)} className="tools-menu">
            {chat && <MenuItem icon={FileText} onClick={() => { setTools(false); suggestions[0].run() }}>Summarize current chat</MenuItem>}
            {chat && <MenuItem icon={MessageSquareText} disabled={busy || chatLoading} onClick={() => { setTools(false); suggestions[1].run() }}>Draft a reply</MenuItem>}
            <MenuItem icon={WandSparkles} onClick={() => { setPrompt('Rewrite this professionally: '); setTools(false); input.current?.focus() }}>Rewrite professionally</MenuItem>
            <MenuItem icon={Sparkles} onClick={() => { setPrompt('Brainstorm five ideas for '); setTools(false); input.current?.focus() }}>Brainstorm ideas</MenuItem>
            <MenuItem icon={Languages} onClick={() => { setPrompt('Translate this into Spanish: '); setTools(false); input.current?.focus() }}>Translate text</MenuItem>
          </Menu>}</div>
          <IconButton icon={Paperclip} label="Attach a document to explain" onClick={() => attach.current.click()} />
          <input ref={attach} type="file" hidden accept="application/pdf,.txt,.csv,.md" onChange={e => { if (e.target.files[0]) { setFile(e.target.files[0]); clearIntent(); input.current?.focus() } e.target.value = '' }} />
          <button type="submit" className="ai-send" aria-label="Send to assistant" title="Send to assistant" disabled={busy}><ArrowUp size={17} strokeWidth={2.35} /></button>
        </div>
      </form>
      <p className="assistant-note">{configured ? 'AI can make mistakes. Check important details.' : 'Gemini is needed for open-ended questions.'}</p>
    </div>
  </aside>
}
