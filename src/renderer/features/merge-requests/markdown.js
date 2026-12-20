import { marked } from 'marked';
import DOMPurify from 'dompurify';

// MR descriptions and comments are third-party text: render GitLab markdown, then strip anything
// active. Images are dropped because GitLab uploads need the session and remote ones can track.
export function mergeRequestMarkdown(text) {
  const html = marked.parse(String(text || ''), { gfm: true, breaks: true, async: false });
  return DOMPurify.sanitize(html, { FORBID_TAGS: ['img', 'style', 'form', 'button'], FORBID_ATTR: ['style'] });
}

// Absolute http(s) URL for a link inside MR text (GitLab uses project-relative links), or null.
export function mergeRequestLink(href, mrUrl) {
  try {
    const url = new URL(href, mrUrl);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}
