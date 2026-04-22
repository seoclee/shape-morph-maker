// State Management
const state = {
    shapes: [], // { name, parts: [{path, color}], transform: {x,y,s} }
    currentIndex: 0,
    progress: 0,
    isPlaying: false,
    speed: 1500,
    easing: 'easeInOutCubic',
    workerBlobUrl: null
};

let lastTime = 0;

// Initialize on Load
window.addEventListener('load', () => {
    console.log("App initializing...");
    initApp();
});

function initApp() {
    const uploadZone = document.getElementById('upload-zone');
    const fileInput = document.getElementById('file-input');
    const speedControl = document.getElementById('speed-control');
    const easingControl = document.getElementById('easing-control');
    const clearBtn = document.getElementById('clear-btn');
    const exportBtn = document.getElementById('export-btn');

    if (!uploadZone || !fileInput) return;

    const initIcons = () => {
        if (typeof lucide !== 'undefined') lucide.createIcons();
        else setTimeout(initIcons, 100);
    };
    initIcons();

    fetch('https://cdnjs.cloudflare.com/ajax/libs/gif.js/0.2.0/gif.worker.js')
        .then(r => r.text())
        .then(t => state.workerBlobUrl = URL.createObjectURL(new Blob([t], { type: 'application/javascript' })))
        .catch(e => console.error("Worker init failed:", e));

    uploadZone.onclick = () => fileInput.click();
    fileInput.onchange = (e) => e.target.files && handleFiles(e.target.files);

    speedControl.oninput = (e) => state.speed = parseInt(e.target.value);
    easingControl.onchange = (e) => state.easing = e.target.value;
    clearBtn.onclick = clearAll;
    exportBtn.onclick = exportGif;

    uploadZone.ondragover = (e) => { e.preventDefault(); e.stopPropagation(); uploadZone.classList.add('dragging'); };
    uploadZone.ondragleave = (e) => { e.preventDefault(); e.stopPropagation(); uploadZone.classList.remove('dragging'); };
    uploadZone.ondrop = (e) => {
        e.preventDefault(); e.stopPropagation();
        uploadZone.classList.remove('dragging');
        if (e.dataTransfer.files) handleFiles(e.dataTransfer.files);
    };
}

async function handleFiles(files) {
    for (const file of files) {
        if (!file.name.toLowerCase().endsWith('.svg')) continue;
        try {
            const content = await file.text();
            const extracted = extractAllPartsAndTransform(content);
            if (extracted.parts.length > 0) {
                state.shapes.push({ name: file.name, parts: extracted.parts, transform: extracted.transform });
                renderSequence();
                updateControls();
                if (state.shapes.length === 1) renderState(0, 0);
                else if (state.shapes.length > 1 && !state.isPlaying) startAnimation();
            }
        } catch (err) { console.error("Error processing file:", file.name, err); }
    }
}

function startAnimation() {
    state.isPlaying = true;
    state.progress = 0;
    lastTime = 0;
    requestAnimationFrame(animate);
}

function extractAllPartsAndTransform(svgString) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgString, 'image/svg+xml');
    const svgEl = doc.querySelector('svg');
    const elements = Array.from(doc.querySelectorAll('path, circle, rect, ellipse, polygon, polyline, line'));
    const parts = [];
    
    // Create a temporary hidden div in the REAL DOM to read computed styles
    const tempDiv = document.createElement('div');
    tempDiv.style.position = 'absolute';
    tempDiv.style.visibility = 'hidden';
    tempDiv.innerHTML = svgString;
    document.body.appendChild(tempDiv);
    const realSvg = tempDiv.querySelector('svg');
    
    elements.forEach((el, idx) => {
        if (el.closest('defs') || el.closest('clipPath')) return;
        
        let pathData = '';
        const tag = el.tagName.toLowerCase();
        
        if (tag === 'path') pathData = el.getAttribute('d');
        else if (tag === 'circle') {
            const cx = parseFloat(el.getAttribute('cx') || 0), cy = parseFloat(el.getAttribute('cy') || 0), r = parseFloat(el.getAttribute('r') || 0);
            pathData = `M ${cx-r},${cy} a ${r},${r} 0 1,0 ${r*2},0 a ${r},${r} 0 1,0 ${-r*2},0`;
        } else if (tag === 'rect') {
            const x = parseFloat(el.getAttribute('x') || 0), y = parseFloat(el.getAttribute('y') || 0), w = parseFloat(el.getAttribute('width') || 0), h = parseFloat(el.getAttribute('height') || 0);
            pathData = `M ${x},${y} L ${x+w},${y} L ${x+w},${y+h} L ${x},${y+h} Z`;
        } else if (tag === 'ellipse') {
            const cx = parseFloat(el.getAttribute('cx') || 0), cy = parseFloat(el.getAttribute('cy') || 0), rx = parseFloat(el.getAttribute('rx') || 0), ry = parseFloat(el.getAttribute('ry') || 0);
            pathData = `M ${cx-rx},${cy} a ${rx},${ry} 0 1,0 ${rx*2},0 a ${rx},${ry} 0 1,0 ${-rx*2},0`;
        } else if (tag === 'polygon' || tag === 'polyline') {
            const points = el.getAttribute('points');
            if (points) {
                const pts = points.trim().split(/[\s,]+/).map(parseFloat).filter(n => !isNaN(n));
                if (pts.length >= 2) {
                    pathData = `M ${pts[0]},${pts[1]} ` + pts.reduce((acc, val, i) => (i < 2 ? acc : acc + (i % 2 === 0 ? `L ${val},` : `${val} `)), '');
                    if (tag === 'polygon') pathData += ' Z';
                }
            }
        } else if (tag === 'line') {
            pathData = `M ${el.getAttribute('x1')||0},${el.getAttribute('y1')||0} L ${el.getAttribute('x2')||0},${el.getAttribute('y2')||0}`;
        }

        if (pathData && pathData.trim() !== '' && pathData !== 'none') {
            // Read computed style from the real DOM element
            const realEl = realSvg.querySelectorAll('path, circle, rect, ellipse, polygon, polyline, line')[idx];
            let color = '#111111';
            if (realEl) {
                const style = window.getComputedStyle(realEl);
                color = style.fill && style.fill !== 'none' ? style.fill : (el.getAttribute('fill') || '#111111');
            }
            parts.push({ path: pathData.trim(), color: resolveToRgb(color) });
        }
    });

    document.body.removeChild(tempDiv);

    let bx = 0, by = 0, bw = 500, bh = 500;
    if (svgEl) {
        let vb = svgEl.getAttribute('viewBox');
        if (vb) {
            const m = vb.split(/[\s,]+/).map(parseFloat);
            if (m.length >= 4) [bx, by, bw, bh] = m;
        } else {
            let w = parseFloat(svgEl.getAttribute('width')), h = parseFloat(svgEl.getAttribute('height'));
            if (w && h) { bw = w; bh = h; }
        }
    }
    const targetSize = 350; 
    const scale = Math.min(targetSize / Math.max(bw, 1), targetSize / Math.max(bh, 1));
    const tx = 250 - (bx + bw / 2) * scale, ty = 250 - (by + bh / 2) * scale;
    return { parts, transform: { x: tx, y: ty, s: scale } };
}

function resolveToRgb(c) {
    const canvas = document.createElement('canvas');
    canvas.width = 1; canvas.height = 1;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = c;
    const resolved = ctx.fillStyle; 
    let h = resolved.slice(1);
    if (h.length === 3) h = h.split('').map(x => x + x).join('');
    return `rgb(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)})`;
}

function lerpColor(a, b, amount) {
    const parse = (c) => c.match(/\d+/g).map(Number);
    const [r1, g1, b1] = parse(a), [r2, g2, b2] = parse(b);
    return `rgb(${Math.round(r1 + amount * (r2 - r1))},${Math.round(g1 + amount * (g2 - g1))},${Math.round(b1 + amount * (b2 - b1))})`;
}

function renderSequence() {
    const list = document.getElementById('sequence-list');
    if (!list) return;
    list.innerHTML = state.shapes.length === 0 ? '<div class="empty-state">No shapes added yet</div>' : '';
    state.shapes.forEach((shape, index) => {
        const item = document.createElement('div');
        item.className = 'sequence-item';
        item.innerHTML = `<div class="thumb"><svg viewBox="0 0 500 500" width="16" height="16"><g transform="translate(${shape.transform.x}, ${shape.transform.y}) scale(${shape.transform.s})">${shape.parts.map(p => `<path d="${p.path}" fill="${p.color}"></path>`).join('')}</g></svg></div><span class="name">${shape.name}</span><button onclick="removeShape(${index})"><i data-lucide="x"></i></button>`;
        list.appendChild(item);
    });
    if (typeof lucide !== 'undefined') lucide.createIcons();
}

window.removeShape = (index) => {
    state.shapes.splice(index, 1);
    renderSequence();
    updateControls();
    if (state.shapes.length < 2) { state.isPlaying = false; if (state.shapes.length === 1) renderState(0, 0); else document.getElementById('preview-svg').innerHTML = ''; }
};

function updateControls() { const btn = document.getElementById('export-btn'); if (btn) btn.disabled = state.shapes.length < 2; }
function clearAll() { state.shapes = []; state.isPlaying = false; renderSequence(); updateControls(); document.getElementById('preview-svg').innerHTML = ''; }
function equalizeParts(startParts, endParts) {
    const maxLen = Math.max(startParts.length, endParts.length);
    const s = [...startParts], e = [...endParts];
    if (maxLen === 0) return [[], []];
    while (s.length < maxLen) s.push({ ...s[s.length - 1] });
    while (e.length < maxLen) e.push({ ...e[e.length - 1] });
    return [s, e];
}

function renderState(index, t, intoCtx = null) {
    const preview = document.getElementById('preview-svg');
    if (!preview && !intoCtx) return;
    const startShape = state.shapes[index], endShape = state.shapes[(index + 1) % state.shapes.length];
    if (!startShape || !endShape) return;
    const easedT = ease(t, state.easing), [sParts, eParts] = equalizeParts(startShape.parts, endShape.parts);
    try {
        const interpolators = flubber.interpolateAll(sParts.map(p=>p.path), eParts.map(p=>p.path), { maxSegmentLength: 2 });
        const st = startShape.transform, et = endShape.transform;
        const tx = st.x + (et.x - st.x) * easedT, ty = st.y + (et.y - st.y) * easedT, ts = st.s + (et.s - st.s) * easedT;
        if (!intoCtx) {
            preview.innerHTML = '';
            const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            g.setAttribute('transform', `translate(${tx}, ${ty}) scale(${ts})`);
            interpolators.forEach((interp, i) => {
                const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                p.setAttribute('d', interp(easedT)); p.setAttribute('fill', lerpColor(sParts[i].color, eParts[i].color, easedT));
                g.appendChild(p);
            });
            preview.appendChild(g);
        } else {
            intoCtx.clearRect(0, 0, 500, 500); intoCtx.save(); intoCtx.translate(tx, ty); intoCtx.scale(ts, ts);
            interpolators.forEach((interp, i) => { const p = new Path2D(interp(easedT)); intoCtx.fillStyle = lerpColor(sParts[i].color, eParts[i].color, easedT); intoCtx.fill(p); });
            intoCtx.restore();
        }
    } catch (err) { console.error("Interpolation error:", err); }
}

function animate(time) {
    if (!state.isPlaying || state.shapes.length < 2) return;
    if (!lastTime) lastTime = time;
    const delta = time - lastTime; lastTime = time;
    state.progress += delta / state.speed;
    if (state.progress >= 1) { state.progress = 0; state.currentIndex = (state.currentIndex + 1) % state.shapes.length; }
    renderState(state.currentIndex, state.progress);
    requestAnimationFrame(animate);
}

function ease(t, type) {
    if (type === 'linear') return t;
    if (type === 'easeInOutCubic') return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    if (type === 'bounce') { const n1 = 7.5625, d1 = 2.75; if (t < 1 / d1) return n1 * t * t; else if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + 0.75; else if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + 0.9375; return n1 * (t -= 2.625 / d1) * t + 0.984375; }
    return t;
}

async function exportGif() {
    if (state.shapes.length < 2 || !state.workerBlobUrl) return;
    state.isPlaying = false;
    const overlay = document.getElementById('status-overlay'), text = document.getElementById('status-text');
    overlay.classList.remove('hidden'); text.innerText = "CAPTURING FRAMES...";
    const gif = new GIF({ workers: 2, quality: 10, width: 500, height: 500, workerScript: state.workerBlobUrl, transparent: 'rgba(0,0,0,0)' });
    const ctx = document.getElementById('export-canvas').getContext('2d'), frames = 20;
    for (let i = 0; i < state.shapes.length; i++) {
        text.innerText = `RENDERING ${i+1}/${state.shapes.length}...`;
        for (let j = 0; j < frames; j++) { renderState(i, j / frames, ctx); gif.addFrame(ctx, {copy: true, delay: (state.speed / frames)}); }
    }
    text.innerText = "COMPILING GIF...";
    gif.on('finished', (blob) => { const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = `morph-${Date.now()}.gif`; link.click(); overlay.classList.add('hidden'); state.isPlaying = true; requestAnimationFrame(animate); });
    gif.render();
}
