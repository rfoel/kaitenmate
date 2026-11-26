// Print para o feedback: reduz no navegador (lado maior até 2000 px) e converte para WebP (JPEG onde o
// navegador não gera WebP, como o Safari). Redesenhar no canvas também tira os metadados da foto.
// O Pegada aceita até 2 MB; se passar, tenta de novo menor.

const MAX_SIDE = 2000;
/** 2 MB em base64 (o data URL que vai no JSON). */
const MAX_DATA_URL = Math.floor((2 * 1024 * 1024 * 4) / 3);

export async function shrinkImage(file: Blob): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('not an image');
  const bitmap = await createImageBitmap(file);
  try {
    let scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    for (let i = 0; i < 6; i++) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      let url = canvas.toDataURL('image/webp', 0.85);
      if (!url.startsWith('data:image/webp')) url = canvas.toDataURL('image/jpeg', 0.85);
      if (url.length <= MAX_DATA_URL) return url;
      scale *= 0.75;
    }
    throw new Error('image too large');
  } finally {
    bitmap.close();
  }
}
