import assert from "node:assert/strict";
import { test } from "node:test";
import { boxBatch } from "../src/tasks/dailySpend.js";

test("同一档至少 3 个，优先木质，3 至 9 全开，10 及以上只开 10", () => {
  for (const stock of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 250]) {
    const items = { 2001: { quantity: stock }, 2002: { count: 8 } };
    const batch = boxBatch(items, false);
    assert.equal(batch.itemId, stock < 3 ? 2002 : 2001);
    assert.equal(batch.number, stock < 3 ? 8 : Math.min(stock, 10));
    assert.deepEqual(items, { 2001: { quantity: stock }, 2002: { count: 8 } });
  }
});
test("依次选第一档够数的宝箱，不跨档拼数量，木质授权不动其他档", () => {
  const ids = [2001, 2002, 2003, 2004, 2005];
  const items = Object.fromEntries(ids.map((id) => [id, { id, quantity: 4 }]));
  for (const id of ids) {
    assert.equal(boxBatch(items, false).itemId, id);
    items[id].quantity = 2;
    assert.equal(boxBatch(items, true), undefined);
  }
  assert.equal(boxBatch(items, false), undefined);
  delete items[2001];
  items[2005].quantity = 17;
  assert.equal(boxBatch(items, false).number, 10);
});
test("更低档数据不可信时停止，不把异常当成库存不足", () => {
  for (const item of [
    null,
    {},
    { quantity: -1 },
    { quantity: "1" },
    { quantity: 2, count: 3 },
    { id: 2002, quantity: 1 },
    { itemId: 2003, count: 5 },
    { quantity: 1.5 },
  ]) {
    assert.equal(boxBatch({ 2001: item, 2005: { quantity: 10 } }, false), null);
  }
  for (const items of [undefined, null, [], "bad"])
    assert.equal(boxBatch(items, false), null);
});
