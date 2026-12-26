import { useEffect } from 'react';
import { Link } from 'react-router-dom';

const SITE = 'Docsmith';

export function Privacy() {
  useEffect(() => { document.title = `Privacy — ${SITE}`; }, []);
  return (
    <article className="tool legal">
      <h1>Privacy policy</h1>
      <p className="muted">How {SITE} handles your files and data.</p>

      <h2>Files you process</h2>
      <ul>
        <li><b>Read, Edit, Sign and Organize</b> run entirely on your device. Those files are never uploaded.</li>
        <li><b>In the mobile apps</b>, merge, split, rotate, crop, page numbers, watermark, header &amp; footer, metadata,
          images to PDF, PDF to text and PDF to images also run on your phone.</li>
        <li><b>All other tools</b> (for example conversions, compression, OCR, protect/unlock) send your file over an encrypted
          connection to the {SITE} server. It is processed in a temporary folder that is <b>deleted immediately after the result
          is sent back</b>. Files are not stored, shared, inspected or used for any other purpose.</li>
        <li><b>The desktop app</b> processes everything on your own computer. Nothing is uploaded, except by the AI tools below.</li>
        <li><b>AI tools</b> (Chat with PDF, Summarize, Translate) are optional and only work if the operator has enabled them.
          When you use one, the document and your question are sent to Anthropic, the provider of the Claude AI model,
          to produce the answer. Anthropic handles that data under its own commercial terms and privacy policy. Don&apos;t use
          the AI tools for documents you aren&apos;t allowed to share with a third-party service.</li>
      </ul>

      <h2>Data we collect</h2>
      <ul>
        <li>No account is required, and we don&apos;t ask for your name or email address.</li>
        <li>The server keeps short technical logs (tool used, file size, processing time, and IP address for abuse protection
          and rate limiting). They contain no file contents or file names.</li>
        <li>If the app crashes, a technical error report (error message and page) is sent to help fix it. It never includes your documents.</li>
        <li>Saved signatures and the server address (mobile) are stored only on your device. You can delete saved signatures in the signature dialog.</li>
      </ul>

      <h2>Cookies</h2>
      <p>{SITE} does not use tracking or advertising cookies.</p>

      <p className="muted small">Operators: add your contact details and adjust this page to your jurisdiction (for example GDPR) before going public.</p>
      <p><Link to="/terms">Terms of use</Link> · <Link to="/">All tools</Link></p>
    </article>
  );
}

export function Terms() {
  useEffect(() => { document.title = `Terms — ${SITE}`; }, []);
  return (
    <article className="tool legal">
      <h1>Terms of use</h1>
      <ul>
        <li>{SITE} is provided &quot;as is&quot;, without warranty of any kind. Always keep a copy of your original files.</li>
        <li>Only process files you have the right to use. Do not use the service for unlawful content, or to remove protection
          from documents you are not authorized to unlock.</li>
        <li>Fair use applies: automated or excessive use may be rate-limited or blocked to keep the service available for everyone.</li>
        <li>Conversion results (for example PDF to Word) may differ from the original layout. Check important documents before relying on them.</li>
        <li>Features may change or be discontinued at any time.</li>
      </ul>
      <p className="muted small">Operators: review these terms against your own legal requirements before going public.</p>
      <p><Link to="/privacy">Privacy policy</Link> · <Link to="/">All tools</Link></p>
    </article>
  );
}
