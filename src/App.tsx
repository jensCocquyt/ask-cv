import { Chat } from './chat/Chat';
import { content } from './content';
import { Cv } from './Cv';

// The CV page. Not shown until Jens supplies it: Selected work.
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
            <a className="quiet-link" href={`mailto:${contact.email}`}>
              Contact
            </a>
            <a className="download" href="/jens-cocquyt-cv.pdf" download>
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
            <img className="portrait" src="/portrait.jpg" width={124} height={156} alt={`Portrait of ${identity.name}`} />
          </div>
          <Cv experience={content.experience} skills={content.skills} education={content.education} />
        </main>
        <footer className="footer">
          <ul className="contact-links">
            <li>
              <a href={`mailto:${contact.email}`}>{contact.call_to_action}</a>
            </li>
            <li>
              <a href={contact.linkedin} target="_blank" rel="noopener noreferrer">
                LinkedIn
                {' '}<span className="visually-hidden">(opens in a new tab)</span>
              </a>
            </li>
            <li>
              <a href={contact.github} target="_blank" rel="noopener noreferrer">
                GitHub
                {' '}<span className="visually-hidden">(opens in a new tab)</span>
              </a>
            </li>
          </ul>
          <p className="updated">CV last updated {identity.cv_last_updated}</p>
        </footer>
      </div>
    </Chat>
  );
}
