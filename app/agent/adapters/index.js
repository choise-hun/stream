"use strict";
// 어댑터 등록부. 어댑터끼리는 서로를 모르고, 이 파일만 전부를 안다(H-ARCH-09).
const { ApiError } = require("../http-guard");
const { createStudioOneAdapter } = require("./studio-one");
const { createVscodeAdapter } = require("./vscode");

const ADAPTER_IDS = ["studio-one", "fl-studio", "vscode"];
const VSCODE_PREFIX = "vscode.";

// 명령이 0개인 어댑터. 프로파일의 adapter 값으로는 허용하고 실행하면 COMMAND_UNAVAILABLE이다(C2-D3).
function emptyAdapter(id) {
  return {
    id,
    commands: () => [],
    async execute() {
      throw new ApiError(409, "COMMAND_UNAVAILABLE", "아직 이 PC에서 지원하지 않는 프로그램이에요");
    },
  };
}

// deps = { studioOne: createStudioOneAdapter의 인자, vscode: createVscodeAdapter의 인자(없으면 명령 0개) }
function createAdapters(deps) {
  const map = new Map([
    ["studio-one", createStudioOneAdapter(deps.studioOne)],
    ["fl-studio", emptyAdapter("fl-studio")], // 명령은 V1-F에서 추가한다
    ["vscode", deps.vscode ? createVscodeAdapter(deps.vscode) : emptyAdapter("vscode")],
  ]);
  const get = (id) => map.get(id) || null;

  // 지금의 명령 목록을 한 번 읽어 cid -> 어댑터 ID 조회 함수를 만든다. 알 수 없으면 null.
  function snapshot() {
    const owners = new Map();
    for (const id of ADAPTER_IDS) {
      if (id === "vscode") continue; // 접두어로 소유권을 판정하므로 저장소 상태 조회가 필요 없다.
      for (const c of map.get(id).commands()) if (!owners.has(c.cid)) owners.set(c.cid, id);
    }
    return (cid) => {
      if (typeof cid !== "string") return null;
      return cid.startsWith(VSCODE_PREFIX) ? "vscode" : owners.get(cid) || null;
    };
  }

  const conflict = map.get("studio-one").commands().find((c) => c.cid.startsWith(VSCODE_PREFIX));
  if (conflict) throw new Error(`mapping.json의 cid가 VS Code 명령 접두어(${VSCODE_PREFIX})와 겹칩니다: ${conflict.cid}`);

  return { ids: ADAPTER_IDS, get, snapshot, ownerOf: (cid) => snapshot()(cid) };
}

module.exports = { createAdapters, ADAPTER_IDS };
