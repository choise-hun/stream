// 선 아이콘(24x24). 아이콘 버튼은 항상 aria-label과 title을 함께 쓴다. 제조사 로고는 쓰지 않는다.
const ICON_PATHS = {
  panel: "M3 4h18v16H3z M10 4v16",
  pencil: "m4 16-1 5 5-1L20 8l-4-4z M14 6l4 4",
  chevL: "m14 5-7 7 7 7",
  chevR: "m10 5 7 7-7 7",
  close: "m6 6 12 12 M18 6 6 18",
  command: "m4 6 6 6-6 6 M12 18h8",
  folder: "M3 6h7l2 2h9v11H3z",
  page: "M5 3h9l5 5v13H5z m9 0v5h5",
  link: "M10 13l4-4 M8 16l-2 2a3 3 0 1 1-4-4l4-4a3 3 0 0 1 4 0 M16 8l2-2a3 3 0 1 1 4 4l-4 4a3 3 0 0 1-4 0",
  layers: "m12 3 9 5-9 5-9-5z M3 12l9 5 9-5 M3 16l9 5 9-5",
  action: "M13 2 4 14h7l-1 8 9-12h-7z",
};
function iconSvg(name) {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON_PATHS[name] || ICON_PATHS.action}"/></svg>`;
}
