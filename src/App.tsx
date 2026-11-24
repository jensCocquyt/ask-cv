import { Chat } from './chat/Chat';
import { content } from './content';
import { Cv } from './Cv';

function DownloadIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M3 13h10" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

// The CV page. Not shown until Jens supplies them: portrait, Selected work.
export function App() {
  const { identity, contact } = content;
  return (
    <Chat>
      <div className="page">
        <header className="top-bar">
          <p className="eyebrow" data-passage="identity.eyebrow">
            {identity.eyebrow}
          </p>
          <nav className="top-links" aria-label="Page links">
            <a className="quiet-link" href="#contact">
              Contact
            </a>
            <a className="download" href="/jens-cocquyt-cv.pdf" download>
              <DownloadIcon />
              Download CV
            </a>
          </nav>
        </header>
        <main>
          <div className="header">
            <h1 className="name">{identity.name}</h1>
            <p className="intro" data-passage="identity.intro">
              {identity.intro}
            </p>
          </div>
          <Cv experience={content.experience} skills={content.skills} education={content.education} />
        </main>
        <footer className="footer" id="contact">
          <ul className="contact-links">
            <li>
              <a href={`mailto:${contact.email}`}>{contact.call_to_action}</a>
            </li>
            <li>
              <a href={contact.linkedin}>LinkedIn</a>
            </li>
            <li>
              <a href={contact.github}>GitHub</a>
            </li>
          </ul>
          <p className="updated">CV last updated {identity.cv_last_updated}</p>
        </footer>
      </div>
    </Chat>
  );
}
