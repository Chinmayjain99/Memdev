const excludedElements = [
  'button', 'canvas', 'embed', 'iframe', 'img', 'input', 'menu', 'nav', 'noscript', 'object', 'option',
  'picture', 'script', 'select', 'style', 'svg', 'template', 'textarea', 'video', 'audio',
  '[aria-hidden="true"]', '[role="menu"]', '[role="menuitem"]', '[role="menubar"]',
  '[role="navigation"]', '[role="toolbar"]',
].join(',');

const blockElements = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DIV', 'DL', 'DT', 'FIGCAPTION', 'FIGURE',
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'OL', 'P', 'PRE', 'SECTION',
  'TABLE', 'TBODY', 'TD', 'TFOOT', 'TH', 'THEAD', 'TR', 'UL',
]);

export function extractReadableSelection(selection: Selection | null): string {
  if (!selection || selection.rangeCount === 0) return '';

  const selectedRanges: string[] = [];
  for (let index = 0; index < selection.rangeCount; index += 1) {
    const container = document.createElement('div');
    container.append(selection.getRangeAt(index).cloneContents());
    container.querySelectorAll(excludedElements).forEach((element) => element.remove());
    removeImageUrlOnlyLinks(container);

    const lines: string[] = [];
    appendText(container, lines);
    const text = lines.join('')
      .replace(/\r\n?/g, '\n')
      .replace(/[\t ]+\n/g, '\n')
      .replace(/\n[\t ]+/g, '\n')
      .replace(/https?:\/\/[^\s<>"']+\.(?:avif|bmp|gif|jpe?g|png|svg|webp)(?:[?#][^\s<>"']*)?/gi, '')
      .replace(/[\t ]{2,}/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (text) selectedRanges.push(text);
  }
  return selectedRanges.join('\n\n');
}

const sensitiveFormTerms = /bank(?:ing| account)?|credit card|payment|tax id|social security|\bssn\b|passport|government benefit|job application|employment application|resume|curriculum vitae|admission application/i;
const sensitiveFieldTerms = /(?:^|[_-])(ssn|social_security|tax_id|credit_card|card_number|bank_account|routing_number|passport|resume|application)(?:$|[_-])/i;

export function hasSensitiveFormContext(documentRoot: Document): boolean {
  return [...documentRoot.forms].some((form) => {
    if (form.querySelector('input[type="password"]')) return true;
    const fields = [...form.querySelectorAll('input, select, textarea')];
    if (fields.some((field) => {
      const name = field.getAttribute('name') ?? '';
      const autocomplete = field.getAttribute('autocomplete') ?? '';
      return sensitiveFieldTerms.test(name) || /cc-|bday|transaction-amount|transaction-currency/i.test(autocomplete);
    })) return true;
    return sensitiveFormTerms.test(`${form.getAttribute('action') ?? ''} ${form.innerText ?? form.textContent ?? ''}`.slice(0, 4000));
  });
}

function appendText(node: Node, output: string[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    output.push(node.nodeValue ?? '');
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;

  const element = node.nodeType === Node.ELEMENT_NODE ? node as Element : null;
  if (element?.tagName === 'BR' || element?.tagName === 'HR') {
    output.push('\n');
    return;
  }
  const isBlock = Boolean(element && blockElements.has(element.tagName));
  if (isBlock) output.push('\n');
  node.childNodes.forEach((child) => appendText(child, output));
  if (isBlock) output.push('\n');
}

function removeImageUrlOnlyLinks(container: HTMLElement): void {
  container.querySelectorAll('a[href]').forEach((link) => {
    const text = link.textContent?.trim() ?? '';
    const imageUrl = /\.(?:avif|bmp|gif|jpe?g|png|svg|webp)(?:[?#].*)?$/i.test(link.getAttribute('href') ?? '');
    const imageFilename = /\.(?:avif|bmp|gif|jpe?g|png|svg|webp)(?:[?#].*)?$/i.test(text);
    if (imageUrl && (!text || text === link.getAttribute('href') || imageFilename)) {
      link.remove();
    }
  });
}
