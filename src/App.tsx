import { useState } from 'react';
import { AskButton } from './chat/AskButton';
import { ChatPanel } from './chat/ChatPanel';
import { chatEnabled } from './chat/enabled';
import { useChat } from './chat/useChat';
import { content } from './content';
import { Cv } from './Cv';

export function App() {
  if (!chatEnabled()) {
    return (
      <div className="layout" data-chat="off">
        <div className="layout__page">
          <Page />
        </div>
      </div>
    );
  }
  return <AppWithChat />;
}

function AppWithChat() {
  const chat = useChat();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const answers = chat.visit.messages.filter((m) => m.role === 'assistant').length;
  return (
    <div className="layout" data-chat={open ? 'open' : 'closed'}>
      {/* The chat covers part of the page, so the page is out of reach while it is open; a click on it closes the chat. */}
      <div className="layout__page" inert={open}>
        <Page />
      </div>
      {open && <div className="chat-backdrop" aria-hidden="true" onClick={() => setOpen(false)} />}
      {open && <ChatPanel chat={chat} draft={draft} onDraft={setDraft} onClose={() => setOpen(false)} />}
      {/* Outside the panel, so closing the panel during the bot check doesn't remove it.
          Not id="turnstile": the browser would expose the div as window.turnstile and the script would never load. */}
      <div id="turnstile-box" className="turnstile" />
      <AskButton open={open} answers={answers} onOpen={() => setOpen(true)} />
    </div>
  );
}

function Page() {
  const { identity, contact } = content;
  return (
    <div className="page">
      <header className="top-bar">
        <p className="eyebrow">{keepHyphenatedWords(identity.eyebrow)}</p>
        <nav className="top-links" aria-label="Page links">
          <a className="quiet-link" href={`mailto:${contact.email}`}>
            {contact.call_to_action}
          </a>
          <a className="download" href="/jens-cocquyt-cv.pdf" download>
            Download CV
          </a>
        </nav>
      </header>
      <main>
        <div className="header">
          <h1 className="name">{identity.name}</h1>
          <p className="intro">{identity.intro}</p>
          <img className="portrait" src="/portrait.jpg" alt={`Portrait of ${identity.name}`} />
        </div>
        <Cv experience={content.experience} skills={content.skills} education={content.education} languages={identity.spoken_languages} />
      </main>
      <footer className="footer">
        <ul className="contact-links">
          <li>
            <a href={`mailto:${contact.email}`}>{contact.call_to_action}</a>
          </li>
          <li>
            <a href={contact.linkedin} target="_blank" rel="noopener noreferrer">
              LinkedIn <span className="visually-hidden">(opens in a new tab)</span>
            </a>
          </li>
          <li>
            <a href={contact.github} target="_blank" rel="noopener noreferrer">
              GitHub <span className="visually-hidden">(opens in a new tab)</span>
            </a>
          </li>
        </ul>
      </footer>
    </div>
  );
}

// "full-stack" must not break at its hyphen on narrow screens.
function keepHyphenatedWords(text: string) {
  return text.split(/(\S+-\S+)/).map((part, i) =>
    i % 2 ? (
      <span key={i} className="no-break">
        {part}
      </span>
    ) : (
      part
    ),
  );
}
