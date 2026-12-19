/* Puts text on the clipboard, also when it still has to be made. Safari only
   allows the copy within the click, so the text goes in as a promise: the
   browser waits for it, the click does not expire while a request runs. */
export async function copyTextToClipboard(
  text: string | Promise<string>,
): Promise<void> {
  const clipboard = navigator.clipboard;
  if (typeof ClipboardItem !== "undefined" && clipboard?.write) {
    const blob = Promise.resolve(text).then(
      (value) => new Blob([value], { type: "text/plain" }),
    );
    await clipboard.write([new ClipboardItem({ "text/plain": blob })]);
    return;
  }
  await clipboard.writeText(await text);
}
