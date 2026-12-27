// Shell entry point.
import './shell/styles.css';
import { boot } from './shell/app';
import { registerServiceWorker } from './shell/pwa';

const root = document.getElementById('app');
if (root) {
  boot(root).catch((e) => {
    root.textContent = `Retro Emu could not start: ${e instanceof Error ? e.message : String(e)}`;
    root.className = 'boot-error';
  });
}

registerServiceWorker();
