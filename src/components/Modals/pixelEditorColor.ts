// Windows 95 8-bit palette reconstruction, in original index order.
// https://lospec.com/palette-list/windows-95-256-colours
export function colorPanel(panel: HTMLElement, initial: string, apply: (hex: string) => void, dismiss: () => void) {
  const presets = `
    000000 800000 008000 808000 000080 800080 008080 C0C0C0 C0DCC0 A6CAF0 2A3FAA 2A3FFF 2A5F00 2A5F55 2A5FAA 2A5FFF
    2A7F00 2A7F55 2A7FAA 2A7FFF 2A9F00 2A9F55 2A9FAA 2A9FFF 2ABF00 2ABF55 2ABFAA 2ABFFF 2ADF00 2ADF55 2ADFAA 2ADFFF
    2AFF00 2AFF55 2AFFAA 2AFFFF 550000 550055 5500AA 5500FF 551F00 551F55 551FAA 551FFF 553F00 553F55 553FAA 553FFF
    555F00 555F55 555FAA 555FFF 557F00 557F55 557FAA 557FFF 559F00 559F55 559FAA 559FFF 55BF00 55BF55 55BFAA 55BFFF
    55DF00 55DF55 55DFAA 55DFFF 55FF00 55FF55 55FFAA 55FFFF 7F0000 7F0055 7F00AA 7F00FF 7F1F00 7F1F55 7F1FAA 7F1FFF
    7F3F00 7F3F55 7F3FAA 7F3FFF 7F5F00 7F5F55 7F5FAA 7F5FFF 7F7F00 7F7F55 7F7FAA 7F7FFF 7F9F00 7F9F55 7F9FAA 7F9FFF
    7FBF00 7FBF55 7FBFAA 7FBFFF 7FDF00 7FDF55 7FDFAA 7FDFFF 7FFF00 7FFF55 7FFFAA 7FFFFF AA0000 AA0055 AA00AA AA00FF
    AA1F00 AA1F55 AA1FAA AA1FFF AA3F00 AA3F55 AA3FAA AA3FFF AA5F00 AA5F55 AA5FAA AA5FFF AA7F00 AA7F55 AA7FAA AA7FFF
    AA9F00 AA9F55 AA9FAA AA9FFF AABF00 AABF55 AABFAA AABFFF AADF00 AADF55 AADFAA AADFFF AAFF00 AAFF55 AAFFAA AAFFFF
    D40000 D40055 D400AA D400FF D41F00 D41F55 D41FAA D41FFF D43F00 D43F55 D43FAA D43FFF D45F00 D45F55 D45FAA D45FFF
    D47F00 D47F55 D47FAA D47FFF D49F00 D49F55 D49FAA D49FFF D4BF00 D4BF55 D4BFAA D4BFFF D4DF00 D4DF55 D4DFAA D4DFFF
    D4FF00 D4FF55 D4FFAA D4FFFF FF0055 FF00AA FF1F00 FF1F55 FF1FAA FF1FFF FF3F00 FF3F55 FF3FAA FF3FFF FF5F00 FF5F55
    FF5FAA FF5FFF FF7F00 FF7F55 FF7FAA FF7FFF FF9F00 FF9F55 FF9FAA FF9FFF FFBF00 FFBF55 FFBFAA FFBFFF FFDF00 FFDF55
    FFDFAA FFDFFF FFFF55 FFFFAA CCCCFF FFCCFF 33FFFF 66FFFF 99FFFF CCFFFF 007F00 007F55 007FAA 007FFF 009F00 009F55
    009FAA 009FFF 00BF00 00BF55 00BFAA 00BFFF 00DF00 00DF55 00DFAA 00DFFF 00FF55 00FFAA 2A0000 2A0055 2A00AA 2A00FF
    2A1F00 2A1F55 2A1FAA 2A1FFF 2A3F00 2A3F55 FFFBF0 A0A0A4 808080 FF0000 00FF00 FFFF00 0000FF FF00FF 00FFFF FFFFFF
  `.trim().split(/\s+/);
  panel.classList.add('cp-dialog');
  panel.innerHTML = `
    <div class="cp-head"><strong>Choose paint color</strong>
      <span class="cp-sample"><i title="Current"></i><i title="New"></i></span>
    </div>
    <div class="cp-layout">
      <div>
        <div class="cp-field" aria-label="Saturation and brightness"><i class="cp-dot"></i></div>
        <input class="cp-hue" type="range" min="0" max="360" step="1" aria-label="Hue">
        <div class="cp-fields">
          <label class="cp-hex">Hex #<input spellcheck="false" autocomplete="off" aria-label="Hex color"></label>
          ${['R','G','B','A'].map(c => '<label>' + c + '<input type="number" min="0" max="255" step="1" inputmode="numeric" aria-label="' + c + '"></label>').join('')}
        </div>
      </div>
      <div><b>Windows 95</b> · 256 colors<div class="cp-presets" role="group" aria-label="Windows 95 colors"></div></div>
    </div>
    <div class="cp-actions"><button class="cp-cancel">Cancel</button><button class="cp-ok pe-primary">Use color</button></div>`;
  const field = panel.querySelector<HTMLElement>('.cp-field')!;
  const dot = panel.querySelector<HTMLElement>('.cp-dot')!;
  const hue = panel.querySelector<HTMLInputElement>('.cp-hue')!;
  const [hex, ...channels] = Array.from(panel.querySelectorAll('.cp-fields input')) as HTMLInputElement[];
  const grid = panel.querySelector<HTMLElement>('.cp-presets')!;
  const ok = panel.querySelector<HTMLButtonElement>('.cp-ok')!;
  const [before, after] = Array.from(panel.querySelectorAll('.cp-sample i')) as HTMLElement[];
  before.style.background = initial;
  let h = 0, s = 0, v = 0, value = initial;
  const buttons = presets.map(code => {
    const btn = document.createElement('button');
    btn.title = '#' + code;
    btn.setAttribute('aria-label', btn.title);
    btn.style.background = btn.title;
    btn.onclick = () => setHex(code);
    grid.appendChild(btn);
    return btn;
  });
  let selected: HTMLButtonElement | undefined;
  function sync(rgb: number[], editing: HTMLInputElement | undefined = undefined) {
    value = '#' + (rgb[3] === 255 ? rgb.slice(0, 3) : rgb).map(n => n.toString(16).padStart(2, '0')).join('').toUpperCase();
    after.style.background = value;
    if (editing !== hex) hex.value = value.slice(1);
    channels.forEach((input, i) => { if (input !== editing) input.value = String(rgb[i]); });
    hue.value = String(h);
    field.style.backgroundColor = 'hsl(' + h + ' 100% 50%)';
    dot.style.left = s * 100 + '%';
    dot.style.top = (1 - v) * 100 + '%';
    ok.disabled = false;
    for (const input of [hex, ...channels]) input.removeAttribute('aria-invalid');
    const index = presets.indexOf(value.slice(1, 7));
    if (selected) { selected.tabIndex = -1; selected.removeAttribute('aria-pressed'); }
    selected = buttons[index];
    buttons[0].tabIndex = selected ? -1 : 0;
    if (selected) { selected.tabIndex = 0; selected.setAttribute('aria-pressed', 'true'); }
  }
  function fromRgb(rgb: number[], editing: HTMLInputElement | undefined = undefined) {
    const [r, g, b] = rgb;
    const max = Math.max(r, g, b), delta = max - Math.min(r, g, b);
    if (delta) {
      const sector = max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
      h = (sector * 60 + 360) % 360;
    }
    s = max ? delta / max : 0;
    v = max / 255;
    sync(rgb, editing);
  }
  function setHex(code: string, editing: HTMLInputElement | undefined = undefined) {
    const rgb = code.match(/../g)!.map(pair => parseInt(pair, 16));
    if (rgb.length === 3) rgb.push(255);
    fromRgb(rgb, editing);
  }
  function fromHsv() {
    const rgb = [5, 3, 1].map(offset => {
      const k = (offset + h / 60) % 6;
      return Math.round(255 * v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1))));
    });
    rgb.push(value.length === 9 ? parseInt(value.slice(7), 16) : 255);
    sync(rgb);
  }
  function pick(e: PointerEvent) {
    const box = field.getBoundingClientRect();
    s = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width));
    v = 1 - Math.max(0, Math.min(1, (e.clientY - box.top) / box.height));
    fromHsv();
  }
  field.onpointerdown = e => {
    if (!e.isPrimary || e.button !== 0) return;
    field.setPointerCapture(e.pointerId);
    pick(e);
  };
  field.onpointermove = e => { if (field.hasPointerCapture(e.pointerId)) pick(e); };
  hue.oninput = () => { h = hue.valueAsNumber; fromHsv(); };
  hex.oninput = () => {
    const code = hex.value.trim().replace(/^#/, '').toUpperCase();
    if (hex.value !== code) hex.value = code;
    if (/^[A-F0-9]{6}(?:[A-F0-9]{2})?$/.test(code) && code.slice(6) !== '00') setHex(code, hex);
    else { hex.setAttribute('aria-invalid', 'true'); ok.disabled = true; }
  };
  for (const input of channels) input.oninput = () => {
    for (const c of channels) c.setAttribute('aria-invalid', String(!/^\d{1,3}$/.test(c.value) || !c.validity.valid));
    ok.disabled = channels.some(c => c.getAttribute('aria-invalid') === 'true');
    if (!ok.disabled) fromRgb(channels.map(c => c.valueAsNumber), input);
  };
  for (const btn of buttons) btn.tabIndex = -1;
  channels[3].min = '1';
  channels[3].title = 'Opacity (1–255)';
  setHex(initial.slice(1));
  hex.autofocus = true;
  ok.onclick = () => { apply(value); dismiss(); };
  panel.querySelector<HTMLButtonElement>('.cp-cancel')!.onclick = dismiss;
}
