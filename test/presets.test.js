'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createProfileStore, validateLayout, UUID_RE } = require('../app/agent/profiles');
const { generatePresets } = require('../scripts/generate-studio-one-presets');
const categories = require('../app/presets/studio-one-categories.json');
const vendor = require('../app/presets/studio-one-vendor.json');
const category = require('../app/presets/studio-one-category.json');

const presetsDir = path.join(__dirname, '../app/presets');
const GEOMETRY = { phone: [4, 6], tablet: [8, 4], desktop: [8, 4] };

function checkReachability(preset, expected) {
  const { layouts } = preset.profile;
  assert.deepEqual(Object.keys(layouts).sort(), Object.keys(GEOMETRY).sort());
  for (const [device, [cols, rows]] of Object.entries(GEOMETRY)) {
    const layout = layouts[device];
    const { pages, folders } = layout;
    const cap = cols * rows;
    assert.deepEqual([layout.cols, layout.rows], [cols, rows]);
    assert.deepEqual(validateLayout(layout, { adapter: 'studio-one', ownerOf: () => undefined }), layout);
    assert.ok([...pages, ...folders].every((group) => group.slots.length <= cap));
    const byId = new Map(folders.map((folder) => [folder.id, folder]));
    const visited = new Set();
    const reached = pages.flatMap((page) => page.slots.slice(0, cap).flatMap(({ action }) => {
      assert.equal(action.type, 'folder');
      const folder = byId.get(action.folderId);
      assert.ok(folder);
      assert.ok(!visited.has(folder.id));
      visited.add(folder.id);
      return folder.slots.slice(0, cap).map(({ action }) => {
        assert.equal(action.type, 'command');
        assert.equal(action.repoId, null);
        return action.cid;
      });
    }));
    assert.equal(visited.size, folders.length);
    assert.deepEqual(reached.sort(), [...expected].sort(), `${preset.presetId} / ${device}`);
  }
}

test('E2-T1 배포 프리셋: 기기별로 118 CID 전수에 정확히 한 번 도달', () => {
  const cids = Object.keys(categories);
  assert.equal(cids.length, 118);
  assert.ok(Object.values(categories).every(({ basis }) => basis.trim()));
  checkReachability(vendor, cids);
  checkReachability(category, cids);
  for (const [device, [cols, rows]] of Object.entries(GEOMETRY)) {
    const groups = (layout) => layout.folders.map((f) => [f.name, f.slots.length]);
    const cap = cols * rows;
    const split = (name, count) => {
      const parts = Math.ceil(count / cap);
      return Array.from({ length: parts }, (_, i) => [
        parts === 1 ? name : `${name} (${i + 1}/${parts})`, Math.min(cap, count - i * cap),
      ]);
    };
    assert.deepEqual(groups(vendor.profile.layouts[device]), [
      ...split('Arturia', 28), ['Cableguys', 2], ['FabFilter', 12], ['Soundtoys', 23],
      ['Spectrasonics', 1], ...split('Universal Audio (UADx)', 51), ['Xfer Records', 1],
    ]);
    const categoryLayout = category.profile.layouts[device];
    assert.deepEqual(groups(categoryLayout), [
      ...split('Comp', 29), ['EQ', 10], ['Preamp & Strip', 10], ['Reverb', 13], ['Delay', 10],
      ['Modulation', 11], ['Saturation & Tape', 13], ['Filter', 8], ['Creative & Vocal', 12], ['Utility & Mic', 2],
    ]);
    for (const folder of categoryLayout.folders) {
      for (const { action } of folder.slots) {
        assert.equal(categories[action.cid].category, folder.name.replace(/ \(\d+\/\d+\)$/, ''));
      }
    }
  }
});

test('E2-T1/T2 생성기: 폴더·페이지 분할, 정규화, 미분류 및 입력 순서 독립성', () => {
  const known = Object.keys(categories).find((cid) => categories[cid].category === 'Comp');
  const longVendor = 'A'.repeat(45);
  const longName = '긴'.repeat(70);
  const mapping = [
    ...Array.from({ length: 34 }, (_, i) => ({ cid: `v${i}`, vendor: `Vendor ${String(i).padStart(2, '0')}`, name: 'Test' })),
    ...Array.from({ length: 33 }, (_, i) => ({ cid: `a${i}`, vendor: i % 2 ? `  ${longVendor}\t Group ` : `${longVendor} Group`, name: longName })),
    { cid: known, vendor: '  ', name: '분류표에 등록됨' },
    { cid: 'new-cid', name: ' 미등록 ' },
  ];
  const output = generatePresets(mapping);
  assert.deepEqual(generatePresets([...mapping].reverse()), output);
  checkReachability(output.vendor, mapping.map((item) => item.cid));
  checkReachability(output.category, mapping.map((item) => item.cid));
  for (const [device, [cols, rows]] of Object.entries(GEOMETRY)) {
    const v = output.vendor.profile.layouts[device];
    const c = output.category.profile.layouts[device];
    assert.deepEqual(v.pages.map((p) => p.name), ['제조사별 1', '제조사별 2']);
    assert.equal(v.pages[0].slots.length, cols * rows);
    assert.match(v.folders[0].name, / \(1\/2\)$/);
    assert.equal(v.folders[0].name.length, 40);
    assert.equal(v.folders[0].slots[0].label, '긴'.repeat(39) + '…');
    assert.equal(v.folders.at(-1).name, '기타');
    assert.equal(c.folders[0].name, 'Comp');
    assert.match(c.folders.at(-1).name, /^미분류 \(/);
    assert.ok(c.folders.some((f) => f.name.startsWith('미분류') &&
      f.slots.some((b) => b.label === '미등록' && b.action.cid === 'new-cid')));
  }
  assert.throws(() => generatePresets([...mapping, mapping[0]]), /중복 CID/);
  assert.throws(() => generatePresets(mapping.slice(0, 1).concat({ cid: '', name: 'Test' })), /cid 또는 name/);
  assert.throws(() => generatePresets(Array.from({ length: 51 }, (_, i) => ({
    cid: `over${i}`, vendor: `Vendor ${i}`, name: 'Test',
  }))), /폴더는 0~50개/);
});

test('E2-T3 Studio One 프리셋 3종의 편집·내보내기·불러오기는 원본과 기존 사용자 파일 보존', (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sds-e2b-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const ids = [vendor.presetId, category.presetId, 'studio-one-default'];
  const files = ['studio-one-vendor.json', 'studio-one-category.json', 'studio-one.json'];
  const bytes = (id) => fs.readFileSync(path.join(dataDir, 'profiles', `${id}.json`));
  const originalPresetBytes = files.map((file) => fs.readFileSync(path.join(presetsDir, file)));
  // 초기 마이그레이션을 거친 기존 사용자 프로파일에 편집 배치가 들어 있는 상태.
  fs.writeFileSync(path.join(dataDir, 'layout.json'), JSON.stringify({
    cols: 4, rows: 6, pages: [{ name: '기존 페이지', slots: [{ cid: 'existing-cid', label: '기존 버튼' }] }],
  }));
  const store = createProfileStore({
    dataDir, presetsDir, adapters: { ids: ['studio-one'], snapshot: () => () => undefined },
    log: { log() {}, error: (message) => assert.fail(message) },
  });
  const [existing] = store.list();
  assert.equal(store.get(existing.id).layouts.phone.pages[0].slots[0].action.cid, 'existing-cid');
  const before = new Map([[existing.id, bytes(existing.id)]]);
  for (const presetId of ids) {
    const created = store.create({ presetId, name: '같은 이름' });
    assert.match(created.id, UUID_RE);
    assert.ok(!before.has(created.id));
    const layout = created.layouts.phone;
    layout.pages[0].name = '편집한 페이지';
    assert.equal(store.saveLayout(created.id, 'phone', layout.revision, layout), 2);
    const exported = store.export(created.id);
    assert.equal(exported.profile.layouts.phone.pages[0].name, '편집한 페이지');
    const saved = bytes(created.id);
    const imported = store.import(JSON.parse(JSON.stringify(exported)));
    assert.match(imported.id, UUID_RE);
    assert.ok(!before.has(imported.id));
    assert.notEqual(imported.id, created.id);
    assert.deepEqual(store.export(imported.id).profile, exported.profile);
    before.set(created.id, saved);
    before.set(imported.id, bytes(imported.id));
    for (const [id, buffer] of before) assert.deepEqual(bytes(id), buffer);
  }
  assert.equal(store.list().length, 7);
  assert.deepEqual(files.map((file) => fs.readFileSync(path.join(presetsDir, file))), originalPresetBytes);
});
