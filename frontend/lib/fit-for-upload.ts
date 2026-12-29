/** Student papers may be PDF, JPG or PNG of up to 5 MB. A phone photo that is larger, or of another kind, is made into a smaller JPG. */
const LIMIT = 5 * 1024 * 1024;

export async function fitForUpload(file: File): Promise<File> {
  const allowed = /\.(pdf|jpe?g|png)$/i.test(file.name);
  if (allowed && file.size <= LIMIT) return file;
  if (/\.pdf$/i.test(file.name) || file.type === "application/pdf") throw new Error("The PDF is larger than 5 MB.");
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, 2400 / Math.max(picture.width, picture.height));
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(picture.width * scale), height: Math.round(picture.height * scale) });
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The picture could not be made smaller.");
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  const smaller = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
  if (!smaller || smaller.size > LIMIT) throw new Error("The picture could not be made smaller.");
  return new File([smaller], file.name.replace(/\.[^.]*$/, "") + ".jpg", { type: "image/jpeg" });
}
