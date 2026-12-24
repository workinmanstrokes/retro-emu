// Getting a ROM file from the player: a file chooser (any file type, so phones do not grey files out) and,
// on desktop, drag and drop.
export type FileHandler = (name: string, bytes: Uint8Array) => void;

async function read(file: File, onFile: FileHandler): Promise<void> {
  onFile(file.name, new Uint8Array(await file.arrayBuffer()));
}

export function createRomPicker(onFile: FileHandler): { open(): void; input: HTMLInputElement } {
  const input = document.createElement('input');
  input.type = 'file';
  input.id = 'rom-input';
  input.hidden = true;
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    input.value = ''; // picking the same file twice must still fire
    if (file) void read(file, onFile);
  });
  document.body.append(input);
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', (e) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file) void read(file, onFile);
  });
  return { open: () => input.click(), input };
}
