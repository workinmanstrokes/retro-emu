// The Sound tab: one card per channel with its registers in words and numbers and one cycle of its waveform.
import { h } from './dom';
import type { Ctx, View } from './types';

const WAVE_W = 128, WAVE_H = 32;

export function createAudioView(ctx: Ctx): View {
  const cards = new Map<string, { facts: HTMLElement; g: CanvasRenderingContext2D }>();
  const el = h('section', { className: 'view audio-view' });

  const fmt = (k: string, v: number): string => (k === 'hz' ? `${v.toFixed(1)} Hz` : `${k} ${Number.isInteger(v) ? v : v.toFixed(2)}`);
  return {
    el,
    refresh() {
      for (const ch of ctx.debug.audio()) {
        let card = cards.get(ch.name);
        if (!card) {
          const canvas = h('canvas', { className: 'wave', width: WAVE_W, height: WAVE_H });
          canvas.setAttribute('role', 'img');
          canvas.setAttribute('aria-label', `${ch.name} waveform`);
          const facts = h('p', { className: 'facts' });
          card = { facts, g: canvas.getContext('2d')! };
          cards.set(ch.name, card);
          el.append(h('div', { className: 'card' }, h('h3', { textContent: ch.name }), canvas, facts));
        }
        const on = ch.state.enabled === 1 || ch.state.enabled === undefined;
        card.facts.textContent = Object.entries(ch.state).filter(([k]) => k !== 'enabled').map(([k, v]) => fmt(k, v)).join(' · ') + (on ? '' : ' · off');
        const g = card.g;
        g.fillStyle = '#0d0d12';
        g.fillRect(0, 0, WAVE_W, WAVE_H);
        g.strokeStyle = on ? '#e5483c' : '#555570';
        g.beginPath();
        const n = ch.wave.length;
        let prev = 0;
        for (let i = 0; i < n; i++) { // a stepped line: the level holds until the next sample
          const x = (i / n) * WAVE_W, y = WAVE_H - 2 - ch.wave[i] * (WAVE_H - 4);
          if (i === 0) g.moveTo(x, y);
          else { g.lineTo(x, prev); g.lineTo(x, y); }
          prev = y;
        }
        g.lineTo(WAVE_W, prev);
        g.stroke();
      }
    },
  };
}

