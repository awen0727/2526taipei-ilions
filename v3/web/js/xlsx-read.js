/** 讀取 .xlsx（zip＋XML），回傳 { 工作表名稱: [{欄名: 文字}] }。檔案只在瀏覽器內解析。 */
window.readXlsx = async file => {
  "use strict";
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error("這不是 Excel（.xlsx）檔");
  const entries = {};
  let at = view.getUint32(end + 16, true);
  for (let i = view.getUint16(end + 10, true); i > 0; i -= 1) {
    const [size, nameLength, extra, comment, start] = [view.getUint32(at + 20, true), view.getUint16(at + 28, true), view.getUint16(at + 30, true), view.getUint16(at + 32, true), view.getUint32(at + 42, true)];
    entries[new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength))] = { method: view.getUint16(at + 10, true), size, start };
    at += 46 + nameLength + extra + comment;
  }
  const xml = async name => {
    const entry = entries[name];
    if (!entry) return null;
    const from = entry.start + 30 + view.getUint16(entry.start + 26, true) + view.getUint16(entry.start + 28, true);
    const raw = new Blob([bytes.subarray(from, from + entry.size)]);
    const text = await new Response(entry.method ? raw.stream().pipeThrough(new DecompressionStream("deflate-raw")) : raw).text();
    return new DOMParser().parseFromString(text, "application/xml");
  };
  const tags = (node, name) => [...node.getElementsByTagNameNS("*", name)];
  const words = node => tags(node, "t").filter(item => item.parentNode.localName !== "rPh").map(item => item.textContent).join("");
  const shared = await xml("xl/sharedStrings.xml");
  const strings = shared ? tags(shared, "si").map(words) : [];
  const links = Object.fromEntries(tags(await xml("xl/_rels/workbook.xml.rels"), "Relationship").map(node => [node.getAttribute("Id"), node.getAttribute("Target").replace(/^\/?(xl\/)?/, "xl/")]));
  const result = {};
  for (const sheet of tags(await xml("xl/workbook.xml"), "sheet")) {
    const doc = await xml(links[sheet.getAttribute("r:id")]);
    const rows = tags(doc, "row").map(row => {
      const cells = [];
      tags(row, "c").forEach((cell, order) => {
        const letters = (cell.getAttribute("r") || "").match(/^[A-Z]+/);
        const column = letters ? [...letters[0]].reduce((sum, char) => sum * 26 + char.charCodeAt(0) - 64, 0) - 1 : order;
        const value = tags(cell, "v")[0];
        const type = cell.getAttribute("t");
        cells[column] = type === "inlineStr" ? words(cell) : !value ? "" : type === "s" ? strings[Number(value.textContent)] : value.textContent;
      });
      return cells;
    });
    const headers = rows.shift() || [];
    result[sheet.getAttribute("name")] = rows.map(cells => Object.fromEntries(headers.map((key, i) => [key, cells[i] || ""]).filter(([key]) => key))).filter(row => Object.values(row).some(Boolean));
  }
  return result;
};
