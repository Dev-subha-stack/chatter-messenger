import React, { useEffect, useRef, useState } from 'react';
import {
  Bot, Check, ChevronDown, Copy, LoaderCircle, MessageCircle,
  Send, Sparkles, Trash2, X
} from 'lucide-react';
import './AIChatbot.css';

const MODEL_ID = 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC';
const SYSTEM_PROMPT = [
  'You are Chatter AI, a friendly assistant built into the Chatter messaging app.',
  'Be clear, useful and concise. Match the language used by the person.',
  'Help with studying, explanations, brainstorming, writing, coding and everyday questions.',
  'You run locally in the browser and have no live web access. Be honest when unsure or when information may have changed.',
  'You cannot access Chatter messages, contacts, profiles, posts, files or account data unless the person includes information in this AI conversation.',
].join(' ');

const welcomePrompts = [
  'Explain a difficult topic in simple words',
  'Help me write or improve something',
  'Brainstorm an app or project idea',
];

// A single engine is shared by the assistant component in this browser tab.
let sharedEngine = null;
let sharedEnginePromise = null;

async function loadLocalEngine(onProgress) {
  if (sharedEngine) return sharedEngine;
  if (!navigator.gpu) {
    throw new Error('This browser does not support WebGPU. Please try the latest Chrome or Edge on a supported device.');
  }

  if (!sharedEnginePromise) {
    sharedEnginePromise = (async () => {
      const { CreateMLCEngine } = await import('@mlc-ai/web-llm');
      const engine = await CreateMLCEngine(MODEL_ID, {
        initProgressCallback: report => {
          onProgress?.({
            progress: Math.max(0, Math.min(100, Math.round((Number(report?.progress) || 0) * 100))),
            text: report?.text || 'Preparing the local model…',
          });
        },
      });
      sharedEngine = engine;
      return engine;
    })().catch(error => {
      sharedEnginePromise = null;
      throw error;
    });
  }
  return sharedEnginePromise;
}

function readHistory(userId) {
  if (!userId || typeof window === 'undefined') return [];
  try {
    const value = JSON.parse(window.localStorage.getItem('chatter-ai-chat:' + userId) || '[]');
    if (!Array.isArray(value)) return [];
    return value
      .filter(item => item && (item.role === 'user' || item.role === 'assistant') && typeof item.content === 'string')
      .slice(-40)
      .map((item, index) => ({
        id: item.id || ('saved-' + index),
        role: item.role,
        content: item.content.slice(0, 5000),
      }));
  } catch {
    return [];
  }
}

function makeId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export default function AIChatbot({ user }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState(() => readHistory(user?.id));
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState('');
  const [engineStatus, setEngineStatus] = useState(sharedEngine ? 'ready' : 'idle');
  const [modelProgress, setModelProgress] = useState(0);
  const [progressText, setProgressText] = useState('');
  const scrollRef = useRef(null);
  const inputRef = useRef(null);
  const activeUserId = user?.id;

  useEffect(() => {
    setMessages(readHistory(activeUserId));
    setDraft('');
    setError('');
  }, [activeUserId]);

  useEffect(() => {
    if (!activeUserId) return;
    try {
      window.localStorage.setItem(
        'chatter-ai-chat:' + activeUserId,
        JSON.stringify(messages.slice(-40).map(({ role, content, id }) => ({ role, content, id })))
      );
    } catch {
      setError('This browser could not save your chat history.');
    }
  }, [messages, activeUserId]);

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, messages, busy, modelProgress]);

  useEffect(() => {
    if (!open) return undefined;
    const closeOnEscape = event => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [open]);

  const sendMessage = async (overrideText) => {
    const text = String(overrideText ?? draft).trim();
    if (!text || busy || !activeUserId) return;
    if (text.length > 3500) {
      setError('Please keep each message under 3,500 characters.');
      return;
    }

    const userMessage = { id: makeId(), role: 'user', content: text };
    const assistantMessage = { id: makeId(), role: 'assistant', content: '' };
    const nextMessages = [...messages, userMessage];
    setMessages([...nextMessages, assistantMessage]);
    setDraft('');
    setError('');
    setBusy(true);

    try {
      setEngineStatus(current => current === 'ready' || sharedEngine ? 'ready' : 'loading');
      setProgressText(sharedEngine ? 'Local model ready' : 'Downloading and preparing the model…');
      const engine = await loadLocalEngine(report => {
        setEngineStatus('loading');
        setModelProgress(report.progress);
        setProgressText(report.text);
      });
      setEngineStatus('ready');
      setModelProgress(100);
      setProgressText('Ready on this device');

      // Keep the prompt compact enough for the model's 4K context window.
      const context = nextMessages.slice(-8).map(item => ({
        role: item.role,
        content: item.content.slice(-1600),
      }));
      const stream = await engine.chat.completions.create({
        messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...context],
        temperature: 0.7,
        top_p: 0.9,
        max_tokens: 450,
        stream: true,
      });

      let reply = '';
      for await (const chunk of stream) {
        const delta = chunk.choices?.[0]?.delta?.content;
        if (typeof delta === 'string' && delta) {
          reply += delta;
          setMessages(current => current.map(item =>
            item.id === assistantMessage.id ? { ...item, content: reply } : item
          ));
        }
      }
      if (!reply.trim()) throw new Error('The local model returned an empty response. Please try again.');
    } catch (sendError) {
      setMessages(current => current.filter(item => item.id !== assistantMessage.id));
      const message = sendError?.message || 'Something went wrong while running the local model.';
      setError(message.includes('WebGPU') || message.includes('GPU') || message.includes('adapter')
        ? message + ' Chatter AI needs a compatible GPU and enough available graphics memory.'
        : message);
      setEngineStatus(sharedEngine ? 'ready' : 'idle');
    } finally {
      setBusy(false);
      window.setTimeout(() => inputRef.current?.focus(), 40);
    }
  };

  const clearChat = () => {
    if (busy) return;
    setMessages([]);
    setError('');
    setDraft('');
  };

  const copyMessage = async message => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopiedId(message.id);
      window.setTimeout(() => setCopiedId(''), 1400);
    } catch {
      setError('Could not copy this message on your browser.');
    }
  };

  const submit = event => {
    event.preventDefault();
    sendMessage();
  };

  const statusLabel = engineStatus === 'ready'
    ? 'Running locally on this device'
    : engineStatus === 'loading'
      ? (progressText || 'Preparing local model…')
      : 'Private, on-device AI';

  return (
    <>
      <button
        type="button"
        className={'chatter-ai-launcher' + (open ? ' is-open' : '')}
        onClick={() => setOpen(value => !value)}
        aria-label={open ? 'Close Chatter AI' : 'Open Chatter AI assistant'}
        aria-expanded={open}
      >
        {open ? <X size={19} /> : <Sparkles size={19} />}
        <span>{open ? 'Close' : 'Chatter AI'}</span>
        {!open && <i className="chatter-ai-launcher-dot" />}
      </button>

      {open && (
        <section className="chatter-ai-panel" role="dialog" aria-modal="false" aria-label="Chatter AI assistant">
          <header className="chatter-ai-header">
            <div className="chatter-ai-brand">
              <div className="chatter-ai-avatar"><Sparkles size={18} /></div>
              <div>
                <strong>Chatter AI</strong>
                <span><i className={engineStatus === 'ready' ? 'is-ready' : ''} />{statusLabel}</span>
              </div>
            </div>
            <div className="chatter-ai-header-actions">
              <button type="button" onClick={clearChat} disabled={busy || messages.length === 0} title="Clear conversation" aria-label="Clear conversation">
                <Trash2 size={16} />
              </button>
              <button type="button" onClick={() => setOpen(false)} title="Minimise" aria-label="Minimise Chatter AI">
                <ChevronDown size={19} />
              </button>
            </div>
          </header>

          {engineStatus === 'loading' && (
            <div className="chatter-ai-model-progress" role="status" aria-live="polite">
              <div><span>{progressText || 'Preparing the local model…'}</span><b>{modelProgress}%</b></div>
              <i><span style={{ width: modelProgress + '%' }} /></i>
            </div>
          )}

          <div className="chatter-ai-messages" ref={scrollRef} aria-live="polite">
            {messages.length === 0 ? (
              <div className="chatter-ai-welcome">
                <div className="chatter-ai-welcome-icon"><Bot size={26} /></div>
                <span className="chatter-ai-eyebrow">YOUR PRIVATE AI COMPANION</span>
                <h3>Hey{user?.display_name ? ', ' + user.display_name.split(' ')[0] : ''}.</h3>
                <p>Ask anything. Chatter AI runs on this device, not on an AI server.</p>
                <div className="chatter-ai-local-note">
                  <Sparkles size={14} />
                  <span>No API key or account connection. First use downloads the model; after that it is cached in this browser.</span>
                </div>
                <div className="chatter-ai-suggestions">
                  {welcomePrompts.map(prompt => (
                    <button type="button" key={prompt} onClick={() => sendMessage(prompt)} disabled={busy}>{prompt}<span>↗</span></button>
                  ))}
                </div>
              </div>
            ) : messages.map(message => (
              <article className={'chatter-ai-message ' + message.role} key={message.id}>
                {message.role === 'assistant' && <div className="chatter-ai-message-avatar"><Sparkles size={13} /></div>}
                <div className="chatter-ai-message-content">
                  <div className="chatter-ai-bubble">{message.content || (busy ? ' ' : '')}</div>
                  {message.role === 'assistant' && !!message.content && (
                    <button type="button" className="chatter-ai-copy" onClick={() => copyMessage(message)} aria-label="Copy AI response">
                      {copiedId === message.id ? <Check size={12} /> : <Copy size={12} />}
                      {copiedId === message.id ? 'Copied' : 'Copy'}
                    </button>
                  )}
                </div>
              </article>
            ))}
            {busy && (
              <div className="chatter-ai-typing">
                <div className="chatter-ai-message-avatar"><Sparkles size={13} /></div>
                <span><i /><i /><i /></span>
                <small>{engineStatus === 'loading' ? 'Preparing model…' : 'Thinking…'}</small>
              </div>
            )}
          </div>

          {error && (
            <div className="chatter-ai-error" role="alert">
              <span>{error}</span>
              <button type="button" onClick={() => setError('')} aria-label="Dismiss error"><X size={13} /></button>
            </div>
          )}

          <form className="chatter-ai-composer" onSubmit={submit}>
            <textarea
              ref={inputRef}
              value={draft}
              onChange={event => { setDraft(event.target.value); if (error) setError(''); }}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  sendMessage();
                }
              }}
              placeholder="Ask Chatter AI anything…"
              rows={1}
              maxLength={3500}
              aria-label="Message Chatter AI"
              disabled={busy}
            />
            <button type="submit" disabled={busy || !draft.trim()} aria-label="Send message">
              {busy ? <LoaderCircle size={17} className="chatter-ai-spin" /> : <Send size={17} />}
            </button>
          </form>
          <footer className="chatter-ai-footer">
            <span><MessageCircle size={11} /> Saved on this device</span>
            <span>No API key · AI can make mistakes</span>
          </footer>
        </section>
      )}
    </>
  );
}
