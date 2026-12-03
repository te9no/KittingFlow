import { liveQuery } from "dexie";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { db } from "../db";
import { card, layout, palette, spacing, typography } from "../styles/theme";

const PLACEHOLDER_PREFIX = "__tmp_part__";
const MAX_SUGGESTIONS = 8;

const COLUMNS = [
  { key: "productId", label: "製品ID", editable: true },
  { key: "productName", label: "製品名", editable: true },
  { key: "partId", label: "部品ID", editable: true },
  { key: "partName", label: "部品名", editable: false },
  { key: "qty", label: "必要数", editable: true, type: "number" }
];

const inputStyle = (hasError = false) => ({
  width: "100%",
  boxSizing: "border-box",
  padding: "7px 9px",
  border: `1px solid ${hasError ? palette.danger : palette.border}`,
  borderRadius: spacing(1.5),
  background: hasError ? "#fff1f2" : palette.surfaceAlt,
  color: palette.text
});

function parseNumber(value) {
  if (value === "" || value == null) return 0;
  const normalized = typeof value === "string" ? value.replace(/[\s,]/g, "").trim() : value;
  const n = Number(normalized);
  return Number.isFinite(n) ? n : 0;
}

function formatMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "0";
  return n.toLocaleString("ja-JP", { maximumFractionDigits: 2 });
}

function formatPercent(value) {
  if (value == null) return "-";
  const n = Number(value);
  if (!Number.isFinite(n)) return "-";
  return `${Math.round(n * 10) / 10}%`;
}

function calculatedPartUnitPrice(part = {}) {
  if (part.manualUnitPrice !== "" && part.manualUnitPrice != null) {
    return parseNumber(part.manualUnitPrice);
  }
  const purchaseAmount = Number(part.purchaseAmount ?? part.purchasePrice ?? 0);
  const purchaseQuantity = Number(part.purchaseQuantity || 0);
  if (!purchaseAmount || !purchaseQuantity) return 0;
  return purchaseAmount / purchaseQuantity;
}

// 既存IDの付け方（例: PCB001, PCB002）にならって次のIDを提案する
function suggestNextId(ids, fallbackPrefix, reservedIds = []) {
  const used = new Set([...ids, ...reservedIds]);
  const families = new Map();
  for (const id of ids) {
    const match = /^(.*?)(\d+)$/.exec(String(id));
    if (!match) continue;
    const family = families.get(match[1]) || { count: 0, max: 0, width: match[2].length };
    family.count += 1;
    family.max = Math.max(family.max, Number(match[2]));
    family.width = Math.max(family.width, match[2].length);
    families.set(match[1], family);
  }
  let prefix = fallbackPrefix;
  let next = 1;
  let width = 3;
  let best = 0;
  for (const [key, family] of families) {
    if (family.count >= best) {
      best = family.count;
      prefix = key;
      next = family.max + 1;
      width = family.width;
    }
  }
  let candidate = `${prefix}${String(next).padStart(width, "0")}`;
  while (used.has(candidate)) {
    next += 1;
    candidate = `${prefix}${String(next).padStart(width, "0")}`;
  }
  return candidate;
}

function QtyInput({ value, onCommit, label }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const n = Number(draft);
    if (!Number.isFinite(n) || n <= 0) {
      setDraft(String(value));
      return;
    }
    if (n !== value) onCommit(n);
  };
  return (
    <div className="rx-qty">
      <button type="button" onClick={() => value > 1 && onCommit(value - 1)} disabled={value <= 1} aria-label={`${label} を1減らす`}>−</button>
      <input
        type="number"
        min="1"
        inputMode="numeric"
        value={draft}
        aria-label={`${label} の必要数`}
        onChange={(event) => setDraft(event.target.value)}
        onFocus={(event) => event.target.select()}
        onBlur={commit}
        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
      />
      <button type="button" onClick={() => onCommit(value + 1)} aria-label={`${label} を1増やす`}>＋</button>
    </div>
  );
}

function PartAdder({ parts, qtyByPartId, onAddExisting, onCreatePart }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const [newPart, setNewPart] = useState(null);
  const [formError, setFormError] = useState("");
  const inputRef = useRef(null);
  const nameRef = useRef(null);

  const keyword = query.trim().toLowerCase();
  const matches = useMemo(() => {
    const list = keyword
      ? parts.filter((part) => `${part.id} ${part.name || ""}`.toLowerCase().includes(keyword))
      : parts;
    // まだレシピに入っていない部品を先に出す
    return [...list].sort((a, b) => Number(qtyByPartId.has(a.id)) - Number(qtyByPartId.has(b.id))).slice(0, MAX_SUGGESTIONS);
  }, [parts, keyword, qtyByPartId]);

  const exactMatch = keyword && parts.some((part) => part.id.toLowerCase() === keyword || (part.name || "").toLowerCase() === keyword);
  const canCreate = Boolean(keyword) && !exactMatch;
  const optionCount = matches.length + (canCreate ? 1 : 0);

  useEffect(() => setHighlight(0), [keyword]);
  useEffect(() => { if (newPart) nameRef.current?.focus(); }, [Boolean(newPart)]); // eslint-disable-line react-hooks/exhaustive-deps

  const startCreate = () => {
    setNewPart({ name: query.trim(), id: suggestNextId(parts.map((part) => part.id), "PART-"), stock: "0", price: "", qty: "1" });
    setFormError("");
    setOpen(false);
  };

  const choose = async (index) => {
    if (index < matches.length) {
      await onAddExisting(matches[index].id);
      setQuery("");
      inputRef.current?.focus();
    } else if (canCreate) {
      startCreate();
    }
  };

  const handleKeyDown = (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setHighlight((prev) => (optionCount ? (prev + 1) % optionCount : 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight((prev) => (optionCount ? (prev - 1 + optionCount) % optionCount : 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (open && optionCount) choose(highlight);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  };

  const submitNewPart = async (event) => {
    event.preventDefault();
    const error = await onCreatePart(newPart);
    if (error) {
      setFormError(error);
      return;
    }
    setNewPart(null);
    setQuery("");
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const setField = (field) => (event) => setNewPart((prev) => ({ ...prev, [field]: event.target.value }));

  if (newPart) {
    return (
      <form className="rx-newpart" onSubmit={submitNewPart}>
        <div className="rx-newpart__title">新しい部品を登録して、このレシピに追加</div>
        <div className="rx-newpart__grid">
          <label className="rx-newpart__wide">部品名<input ref={nameRef} value={newPart.name} onChange={setField("name")} /></label>
          <label>部品ID<input value={newPart.id} onChange={setField("id")} /></label>
          <label>在庫数<input type="number" min="0" inputMode="numeric" value={newPart.stock} onChange={setField("stock")} /></label>
          <label>単価（任意）<input type="number" min="0" step="any" inputMode="decimal" value={newPart.price} onChange={setField("price")} placeholder="0" /></label>
          <label>必要数<input type="number" min="1" inputMode="numeric" value={newPart.qty} onChange={setField("qty")} /></label>
        </div>
        {formError && <div className="rx-newpart__error">{formError}</div>}
        <div className="rx-newpart__actions">
          <button type="button" className="rx-btn" onClick={() => { setNewPart(null); setTimeout(() => inputRef.current?.focus(), 0); }}>キャンセル</button>
          <button type="submit" className="rx-btn rx-btn--primary">登録して追加</button>
        </div>
        <p className="rx-hint">仕入れ先や画像などの詳細は、あとから「部品」画面で編集できます。</p>
      </form>
    );
  }

  return (
    <div className="rx-adder">
      <div className="rx-adder__field">
        <span aria-hidden="true">＋</span>
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls="rx-adder-list"
          aria-label="追加する部品を検索"
          placeholder="部品名・IDを入力して追加（なければその場で新規登録）"
          value={query}
          onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={handleKeyDown}
        />
      </div>
      {open && (
        <ul className="rx-adder__list" id="rx-adder-list" role="listbox">
          {matches.map((part, index) => {
            const current = qtyByPartId.get(part.id);
            return (
              <li
                key={part.id}
                role="option"
                aria-selected={highlight === index}
                className={highlight === index ? "is-active" : ""}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setHighlight(index)}
                onClick={() => choose(index)}
              >
                <span className="rx-adder__name">{part.name || part.id}</span>
                <span className="rx-adder__meta">{part.id} ・ 在庫 {Number(part.stock || 0)}</span>
                <span className="rx-adder__tag">{current ? `追加済み ×${current} → +1` : "追加"}</span>
              </li>
            );
          })}
          {canCreate && (
            <li
              role="option"
              aria-selected={highlight === matches.length}
              className={`rx-adder__create${highlight === matches.length ? " is-active" : ""}`}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setHighlight(matches.length)}
              onClick={() => choose(matches.length)}
            >
              ＋「{query.trim()}」を新しい部品として登録して追加
            </li>
          )}
          {optionCount === 0 && <li className="rx-adder__empty">部品がまだありません。名前を入力すると新規登録できます。</li>}
        </ul>
      )}
    </div>
  );
}

export default function RecipeTable() {
  const [recipes, setRecipes] = useState([]);
  const [parts, setParts] = useState([]);
  const [products, setProducts] = useState([]);
  const [message, setMessage] = useState(null);
  const [editMode, setEditMode] = useState("easy");
  const [activeGroupId, setActiveGroupId] = useState("");
  const [newGroupId, setNewGroupId] = useState("");
  const [newGroupName, setNewGroupName] = useState("");
  const [duplicateDraft, setDuplicateDraft] = useState({ id: "", name: "" });
  const [groupSearch, setGroupSearch] = useState("");

  const notify = useCallback((text, undo) => setMessage({ text, undo }), []);

  const load = useCallback(async () => {
    const [recipeRows, partRows, productRows] = await Promise.all([
      db.recipes.toArray(),
      db.parts.toArray(),
      db.products.toArray()
    ]);
    setRecipes(recipeRows);
    setParts(partRows);
    setProducts(productRows);
  }, []);

  useEffect(() => {
    const subscription = liveQuery(() => Promise.all([db.recipes.toArray(), db.parts.toArray(), db.products.toArray()])).subscribe({
      next: ([r, p, t]) => { setRecipes(r); setParts(p); setProducts(t); },
      error: () => notify("データを再読み込みしてください。")
    });
    return () => subscription.unsubscribe();
  }, [notify]);

  useEffect(() => {
    if (!message) return undefined;
    const timer = setTimeout(() => setMessage(null), message.undo ? 7000 : 3500);
    return () => clearTimeout(timer);
  }, [message]);

  const partMap = useMemo(() => new Map(parts.map((part) => [part.id, part])), [parts]);
  const selectableParts = useMemo(
    () => parts.filter((part) => part.id && !part.id.startsWith(PLACEHOLDER_PREFIX)),
    [parts]
  );

  const productMap = useMemo(() => {
    const map = new Map();
    for (const product of products) {
      if (product.id) map.set(product.id, product);
      if (product.internalId) map.set(product.internalId, product);
    }
    return map;
  }, [products]);

  const getProductForGroup = useCallback(
    (productId) =>
      products.find((product) => product.status === "template" && (product.id === productId || product.internalId === productId)) ||
      products.find((product) => product.internalId === productId || product.id === productId) ||
      null,
    [products]
  );

  const analyzeGroup = useCallback(
    (group) => {
      const product = getProductForGroup(group.productId);
      const salePrice = Number(product?.salePrice || 0);
      const costTotal = group.recipes.reduce((sum, recipe) => {
        const part = partMap.get(recipe.partId) || {};
        return sum + calculatedPartUnitPrice(part) * Number(recipe.qty || 0);
      }, 0);
      const grossProfit = salePrice - costTotal;
      return {
        salePrice,
        costTotal,
        grossProfit,
        costRate: salePrice > 0 ? (costTotal / salePrice) * 100 : null,
        profitRate: salePrice > 0 ? (grossProfit / salePrice) * 100 : null
      };
    },
    [getProductForGroup, partMap]
  );

  const productGroups = useMemo(() => {
    const groups = new Map();

    for (const product of products) {
      if (product.status !== "template") continue;
      const productId = product.internalId || product.id;
      if (!productId) continue;
      groups.set(productId, { productId, productName: product.name || productId, recipes: [] });
    }

    for (const recipe of recipes) {
      if (!recipe.productId) continue;
      if (!groups.has(recipe.productId)) {
        groups.set(recipe.productId, { productId: recipe.productId, productName: recipe.productName || recipe.productId, recipes: [] });
      }
      groups.get(recipe.productId).recipes.push(recipe);
    }

    return Array.from(groups.values()).sort((a, b) => a.productId.localeCompare(b.productId));
  }, [products, recipes]);

  const productOptions = useMemo(() => {
    const ids = new Set();
    for (const product of products) {
      if (product.id) ids.add(product.id);
      if (product.internalId) ids.add(product.internalId);
    }
    for (const recipe of recipes) {
      if (recipe.productId) ids.add(recipe.productId);
    }
    return Array.from(ids).sort();
  }, [products, recipes]);

  const partOptions = useMemo(() => selectableParts.map((part) => part.id).sort(), [selectableParts]);

  const filteredProductGroups = useMemo(() => {
    const query = groupSearch.trim().toLowerCase();
    if (!query) return productGroups;
    return productGroups.filter((group) =>
      `${group.productId || ""} ${group.productName || ""}`.toLowerCase().includes(query)
    );
  }, [productGroups, groupSearch]);

  const activeGroup = useMemo(
    () => productGroups.find((group) => group.productId === activeGroupId) || productGroups[0] || null,
    [productGroups, activeGroupId]
  );
  const activeAnalysis = useMemo(() => (activeGroup ? analyzeGroup(activeGroup) : null), [activeGroup, analyzeGroup]);
  const activeQtyByPartId = useMemo(
    () => new Map((activeGroup?.recipes || []).map((recipe) => [recipe.partId, Number(recipe.qty || 0)])),
    [activeGroup]
  );

  useEffect(() => setDuplicateDraft({ id: "", name: "" }), [activeGroup?.productId]);

  const getPartName = useCallback(
    (partId) => partMap.get(partId)?.name || partId || "-",
    [partMap]
  );

  // レシピ行だけで成り立っている製品は、最後の部品を外すと一覧から消えてしまうため、
  // 必要なときにテンプレート製品として残す
  const ensureTemplate = async (group) => {
    const hasTemplate = products.some((product) => product.status === "template" && (product.id === group.productId || product.internalId === group.productId));
    if (hasTemplate || (await db.products.get(group.productId))) return;
    await db.products.add({ id: group.productId, name: group.productName || group.productId, internalId: group.productId, status: "template", salePrice: Number(getProductForGroup(group.productId)?.salePrice || 0) });
  };

  /* ---------- 表で編集 ---------- */

  const normalizeRecipePatch = (field, rawValue) => {
    if (field === "qty") {
      const qty = Number(rawValue);
      if (!Number.isFinite(qty) || qty <= 0) {
        return { error: "必要数には 1 以上の数値を入力してください。" };
      }
      return { patch: { qty } };
    }

    const value = String(rawValue ?? "").trim();
    const patch = { [field]: value };

    if (field === "productId") {
      const product = productMap.get(value);
      if (product?.name) patch.productName = product.name;
    }

    if (field === "partId") {
      const part = partMap.get(value);
      if (!part && value) return { error: `部品ID「${value}」は登録されていません。` };
      patch.partName = part?.name || "";
    }

    return { patch };
  };

  const updateRecipe = async (recipe, field, value) => {
    if (String(recipe[field] ?? "") === String(value ?? "").trim()) return;
    const { patch, error } = normalizeRecipePatch(field, value);
    if (error) {
      notify(error);
      return;
    }

    try {
      await db.recipes.update(recipe.id, patch);
      notify("レシピを更新しました。");
      await load();
    } catch (error) {
      console.error(error);
      notify("レシピの更新に失敗しました。");
    }
  };

  const addEmptyRow = async () => {
    await db.recipes.add({ productId: "", productName: "", partId: "", partName: "", qty: 1 });
    notify("空のレシピ行を追加しました。");
    await load();
  };

  const duplicateRecipe = async (recipe) => {
    await db.recipes.add({
      productId: recipe.productId || "",
      productName: recipe.productName || "",
      partId: recipe.partId || "",
      partName: recipe.partName || "",
      qty: Number(recipe.qty || 1)
    });
    notify("レシピを複製しました。");
    await load();
  };

  const deleteRecipe = async (recipe) => {
    const label = `${recipe.productId || "?"} / ${recipe.partId || "?"}`;
    if (!window.confirm(`レシピ「${label}」を削除しますか？`)) return;
    await db.recipes.delete(recipe.id);
    notify("レシピを削除しました。");
    await load();
  };

  /* ---------- かんたん編集 ---------- */

  const addProductGroup = async () => {
    const productName = newGroupName.trim();
    const typedId = newGroupId.trim();

    if (!productName && !typedId) {
      notify("製品名を入力してください。");
      return;
    }

    const productId = typedId || suggestNextId(productGroups.map((group) => group.productId), "P", products.map((product) => product.id));

    if (productGroups.some((group) => group.productId === productId) || (await db.products.get(productId))) {
      notify(`製品ID「${productId}」は既に使われています。別のIDを指定してください。`);
      return;
    }

    await db.products.add({ id: productId, name: productName || productId, internalId: productId, status: "template", salePrice: 0 });
    setNewGroupId("");
    setNewGroupName("");
    setGroupSearch("");
    setActiveGroupId(productId);
    notify(`製品「${productName || productId}」を追加しました。続けて部品を追加できます。`);
    await load();
  };

  const deleteProductGroup = async (group) => {
    const count = group.recipes.length;
    const suffix = count ? `登録されている部品 ${count} 件のレシピも削除されます。` : "部品が登録されていない製品を削除します。";
    if (!window.confirm(`製品「${group.productName}」を削除しますか？\n${suffix}`)) return;

    await db.transaction("rw", db.products, db.recipes, async () => {
      const relatedRecipes = await db.recipes.where("productId").equals(group.productId).toArray();
      await db.recipes.bulkDelete(relatedRecipes.map((recipe) => recipe.id));
      const templateProducts = products.filter((product) => product.status === "template" && (product.id === group.productId || product.internalId === group.productId));
      if (templateProducts.length) await db.products.bulkDelete(templateProducts.map((product) => product.id));
    });

    setActiveGroupId("");
    notify(`製品「${group.productName}」を削除しました。`);
    await load();
  };

  const updateProductGroupName = async (group, rawName) => {
    const productName = String(rawName || "").trim();
    if (!productName || productName === group.productName) return;

    await db.transaction("rw", db.products, db.recipes, async () => {
      const templateProducts = products.filter((product) => product.status === "template" && (product.id === group.productId || product.internalId === group.productId));
      if (templateProducts.length) {
        await Promise.all(templateProducts.map((product) => db.products.update(product.id, { name: productName })));
      } else if (!(await db.products.get(group.productId))) {
        await db.products.add({ id: group.productId, name: productName, internalId: group.productId, status: "template", salePrice: Number(getProductForGroup(group.productId)?.salePrice || 0) });
      }
      const relatedRecipes = await db.recipes.where("productId").equals(group.productId).toArray();
      await Promise.all(relatedRecipes.map((recipe) => db.recipes.update(recipe.id, { productName })));
    });

    notify(`製品名を「${productName}」に変更しました。`);
    await load();
  };

  const updateProductGroupSalePrice = async (group, rawValue) => {
    const salePrice = parseNumber(rawValue);
    if (salePrice === Number(getProductForGroup(group.productId)?.salePrice || 0)) return;
    await db.transaction("rw", db.products, async () => {
      const relatedProducts = products.filter((product) => product.id === group.productId || product.internalId === group.productId);
      if (relatedProducts.length) {
        await Promise.all(relatedProducts.map((product) => db.products.update(product.id, { salePrice })));
      } else {
        await db.products.add({ id: group.productId, name: group.productName || group.productId, internalId: group.productId, status: "template", salePrice });
      }
    });
    notify(`${group.productName} の販売金額を更新しました。`);
    await load();
  };

  const duplicateProductGroup = async (group) => {
    const productName = duplicateDraft.name.trim() || `${group.productName} のコピー`;
    const productId = duplicateDraft.id.trim() || suggestNextId(productGroups.map((item) => item.productId), "P", products.map((product) => product.id));
    if (productGroups.some((item) => item.productId === productId) || (await db.products.get(productId))) {
      notify(`製品ID「${productId}」は既に使われています。別のIDを指定してください。`);
      return;
    }
    await db.transaction("rw", db.products, db.recipes, async () => {
      await db.products.add({ id: productId, name: productName, internalId: productId, status: "template", salePrice: Number(getProductForGroup(group.productId)?.salePrice || 0) });
      if (group.recipes.length) {
        await db.recipes.bulkAdd(group.recipes.map((recipe) => ({ productId, productName, partId: recipe.partId || "", partName: recipe.partName || "", qty: Number(recipe.qty || 1) })));
      }
    });
    setDuplicateDraft({ id: "", name: "" });
    setGroupSearch("");
    setActiveGroupId(productId);
    notify(`「${group.productName}」を「${productName}」として複製しました。`);
    await load();
  };

  const setRecipeQuantity = async (recipe, qty) => {
    await db.recipes.update(recipe.id, { qty });
    await load();
  };

  const removeRecipeFromGroup = async (group, recipe) => {
    const { id, ...rest } = recipe;
    await db.transaction("rw", db.products, db.recipes, async () => {
      if (group.recipes.length <= 1) await ensureTemplate(group);
      await db.recipes.delete(id);
    });
    notify(`「${getPartName(recipe.partId)}」をレシピから外しました。`, async () => {
      await db.recipes.add(rest);
      setMessage(null);
      await load();
    });
    await load();
  };

  const addPartToGroup = async (group, partId) => {
    const part = partMap.get(partId);
    if (!part) {
      notify(`部品ID「${partId}」は登録されていません。`);
      return;
    }
    const existing = group.recipes.find((recipe) => recipe.partId === partId);
    if (existing) {
      const qty = Number(existing.qty || 0) + 1;
      await db.recipes.update(existing.id, { qty, partName: part.name || part.id });
      notify(`「${part.name || partId}」を ×${qty} にしました。`);
    } else {
      await db.recipes.add({ productId: group.productId, productName: group.productName, partId, partName: part.name || part.id, qty: 1 });
      notify(`「${part.name || partId}」を追加しました。`);
    }
    await load();
  };

  // 成功時は null、失敗時はエラーメッセージを返す
  const createPartInGroup = async (group, draft) => {
    const name = String(draft.name || "").trim();
    const id = String(draft.id || "").trim();
    const qty = Number(draft.qty);
    if (!name) return "部品名を入力してください。";
    if (!id) return "部品IDを入力してください。";
    if (!Number.isFinite(qty) || qty <= 0) return "必要数には 1 以上の数値を入力してください。";
    if (await db.parts.get(id)) return `部品ID「${id}」は既に使われています。`;

    await db.transaction("rw", db.parts, db.recipes, async () => {
      await db.parts.add({
        id,
        name,
        stock: Math.max(0, parseNumber(draft.stock)),
        purchaseAmount: 0,
        purchaseQuantity: 0,
        manualUnitPrice: draft.price === "" || draft.price == null ? "" : Math.max(0, parseNumber(draft.price)),
        usageQuantity: 0,
        supplier: "",
        imageUrl: ""
      });
      await db.recipes.add({ productId: group.productId, productName: group.productName, partId: id, partName: name, qty });
    });
    notify(`部品「${name}」を登録して、レシピに追加しました。`);
    await load();
    return null;
  };

  const containerStyle = { maxWidth: layout.maxWidth, margin: "0 auto", padding: spacing(4) };
  const toolbarStyle = { position: "sticky", top: 88, zIndex: 20, display: "flex", justifyContent: "space-between", alignItems: "center", gap: spacing(3), padding: `${spacing(2)} 0`, marginBottom: spacing(3), background: palette.background };
  const buttonStyle = { padding: "8px 14px", borderRadius: spacing(2), border: `1px solid ${palette.primaryDark}`, background: palette.primary, color: "#fff", fontWeight: 700, cursor: "pointer" };
  const modeToggleStyle = { display: "inline-flex", padding: 4, border: `1px solid ${palette.border}`, borderRadius: spacing(2.5), background: palette.surface, boxShadow: "0 1px 4px rgba(15, 23, 42, 0.08)" };
  const modeButtonStyle = (active) => ({ padding: "7px 12px", border: 0, borderRadius: spacing(2), background: active ? palette.primary : "transparent", color: active ? "#fff" : palette.textMuted, fontWeight: 700, cursor: "pointer" });
  const tableGridStyle = { display: "grid", gridTemplateColumns: "minmax(110px, 1fr) minmax(140px, 1.1fr) minmax(110px, 1fr) minmax(140px, 1.1fr) minmax(80px, 0.5fr) minmax(120px, 0.7fr)", gap: spacing(2), alignItems: "center" };

  return (
    <div className="mobile-page recipe-page" style={containerStyle}>
      <header className="page-toolbar recipe-toolbar" style={toolbarStyle}>
        <div>
          <h3 style={{ margin: 0, fontWeight: typography.headingWeight }}>レシピ編集</h3>
          <p style={{ margin: `${spacing(1)} 0 0`, color: palette.textMuted, fontSize: typography.size.sm }}>製品を選んで、使う部品と必要数を登録します。部品の新規登録もここでできます。</p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: spacing(2), flexWrap: "wrap", justifyContent: "flex-end" }}>
          <div style={modeToggleStyle} aria-label="編集モード">
            <button type="button" onClick={() => setEditMode("easy")} style={modeButtonStyle(editMode === "easy")} aria-pressed={editMode === "easy"}>かんたん編集</button>
            <button type="button" onClick={() => setEditMode("table")} style={modeButtonStyle(editMode === "table")} aria-pressed={editMode === "table"}>表で編集</button>
          </div>
          {editMode === "table" && <button onClick={addEmptyRow} style={buttonStyle}>+ 行を追加</button>}
        </div>
      </header>

      {editMode === "easy" && (
        <div className="rx-layout">
          <aside className="rx-side">
            <form className="rx-newgroup" onSubmit={(event) => { event.preventDefault(); addProductGroup(); }}>
              <b>新しい製品</b>
              <input value={newGroupName} onChange={(event) => setNewGroupName(event.target.value)} placeholder="製品名" aria-label="新しい製品名" />
              <div className="rx-newgroup__row">
                <input value={newGroupId} onChange={(event) => setNewGroupId(event.target.value)} placeholder="ID（空欄なら自動）" aria-label="新しい製品ID（任意）" />
                <button type="submit" className="rx-btn rx-btn--primary">作成</button>
              </div>
            </form>

            {productGroups.length > 0 && (
              <label className="rx-product-select">
                <span>編集する製品</span>
                <select value={activeGroup?.productId || ""} onChange={(event) => setActiveGroupId(event.target.value)}>
                  {productGroups.map((group) => (
                    <option key={group.productId} value={group.productId}>{group.productName}（{group.productId}・{group.recipes.length}部品）</option>
                  ))}
                </select>
              </label>
            )}

            <div className="rx-product-list-wrap">
              <div className="recipe-group-search">
                <input type="search" value={groupSearch} onChange={(event) => setGroupSearch(event.target.value)} placeholder="製品ID・製品名で検索" aria-label="製品ID・製品名で検索" />
                <span>{filteredProductGroups.length} 件</span>
              </div>
              <div className="rx-product-list">
                {filteredProductGroups.map((group) => {
                  const active = activeGroup?.productId === group.productId;
                  return (
                    <button type="button" key={group.productId} className={`rx-product${active ? " is-active" : ""}`} aria-pressed={active} onClick={() => setActiveGroupId(group.productId)}>
                      <span className="rx-product__name">{group.productName}</span>
                      <span className="rx-product__meta">{group.productId} ・ {group.recipes.length} 部品</span>
                    </button>
                  );
                })}
                {filteredProductGroups.length === 0 && (
                  <p className="rx-hint">{productGroups.length === 0 ? "製品がまだありません。上のフォームから作成してください。" : "条件に一致する製品がありません。"}</p>
                )}
              </div>
            </div>
          </aside>

          {activeGroup ? (
            <section className="rx-editor" key={activeGroup.productId}>
              <div className="rx-editor__head">
                <label className="rx-editor__name">
                  <span>製品名</span>
                  <input
                    key={`name-${activeGroup.productName}`}
                    defaultValue={activeGroup.productName}
                    onBlur={(event) => {
                      if (!event.target.value.trim()) event.target.value = activeGroup.productName;
                      updateProductGroupName(activeGroup, event.target.value);
                    }}
                    onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
                  />
                </label>
                <label className="rx-editor__price">
                  <span>販売金額</span>
                  <input
                    key={`price-${activeAnalysis.salePrice}`}
                    type="number"
                    min="0"
                    inputMode="decimal"
                    defaultValue={activeAnalysis.salePrice || ""}
                    placeholder="0"
                    onBlur={(event) => updateProductGroupSalePrice(activeGroup, event.target.value)}
                    onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
                  />
                </label>
                <div className="rx-editor__id">ID: {activeGroup.productId}</div>
              </div>

              <div className="rx-stats">
                <div><span>原価総額</span><b>{formatMoney(activeAnalysis.costTotal)}</b></div>
                <div><span>原価率</span><b>{formatPercent(activeAnalysis.costRate)}</b></div>
                <div><span>利益</span><b className={activeAnalysis.grossProfit >= 0 ? "is-plus" : "is-minus"}>{formatMoney(activeAnalysis.grossProfit)}</b></div>
                <div><span>利益率</span><b className={activeAnalysis.grossProfit >= 0 ? "is-plus" : "is-minus"}>{formatPercent(activeAnalysis.profitRate)}</b></div>
              </div>

              <h4 className="rx-section-title">使う部品 <span>{activeGroup.recipes.length} 件</span></h4>

              <PartAdder
                parts={selectableParts}
                qtyByPartId={activeQtyByPartId}
                onAddExisting={(partId) => addPartToGroup(activeGroup, partId)}
                onCreatePart={(draft) => createPartInGroup(activeGroup, draft)}
              />

              <div className="rx-rows">
                {activeGroup.recipes.map((recipe) => {
                  const part = partMap.get(recipe.partId);
                  const qty = Number(recipe.qty || 0);
                  const unitPrice = calculatedPartUnitPrice(part);
                  const name = getPartName(recipe.partId);
                  return (
                    <div className="rx-row" key={recipe.id}>
                      <div className="rx-row__main">
                        <div className="rx-row__name">{name}{!part && <span className="rx-row__warn">未登録の部品</span>}</div>
                        <div className="rx-row__meta">{recipe.partId}{part ? ` ・ 在庫 ${Number(part.stock || 0)} ・ 単価 ${formatMoney(unitPrice)}` : ""}</div>
                      </div>
                      <QtyInput value={qty} label={name} onCommit={(next) => setRecipeQuantity(recipe, next)} />
                      <div className="rx-row__subtotal">{formatMoney(unitPrice * qty)}</div>
                      <button type="button" className="rx-row__remove" onClick={() => removeRecipeFromGroup(activeGroup, recipe)} aria-label={`${name} をレシピから外す`} title="レシピから外す">×</button>
                    </div>
                  );
                })}
                {activeGroup.recipes.length === 0 && (
                  <p className="rx-empty">まだ部品がありません。上の入力欄に部品名を入力して追加してください。</p>
                )}
              </div>

              <details className="rx-more">
                <summary>複製・削除</summary>
                <div className="rx-more__body">
                  <form className="rx-more__dup" onSubmit={(event) => { event.preventDefault(); duplicateProductGroup(activeGroup); }}>
                    <b>この製品を複製</b>
                    <input value={duplicateDraft.name} onChange={(event) => setDuplicateDraft((prev) => ({ ...prev, name: event.target.value }))} placeholder={`${activeGroup.productName} のコピー`} aria-label="複製先の製品名" />
                    <input value={duplicateDraft.id} onChange={(event) => setDuplicateDraft((prev) => ({ ...prev, id: event.target.value }))} placeholder="ID（空欄なら自動）" aria-label="複製先の製品ID（任意）" />
                    <button type="submit" className="rx-btn">複製</button>
                  </form>
                  <button type="button" className="rx-btn rx-btn--danger" onClick={() => deleteProductGroup(activeGroup)}>この製品を削除</button>
                </div>
              </details>
            </section>
          ) : (
            <section className="rx-editor rx-editor--empty">
              <p>製品がまだありません。</p>
              <p className="rx-hint">「新しい製品」に名前を入力して作成すると、ここで部品を追加できます。</p>
            </section>
          )}
        </div>
      )}

      {editMode === "table" && (
        <section style={card({ padding: 0, overflow: "hidden" })}>
          <div style={{ overflowX: "auto" }}><div style={{ minWidth: 820 }}>
            <div style={{ ...tableGridStyle, padding: `${spacing(2)} ${spacing(3)}`, background: palette.surfaceAlt, borderBottom: `1px solid ${palette.border}`, fontWeight: 700 }}>{COLUMNS.map((column) => <div key={column.key}>{column.label}</div>)}<div style={{ textAlign: "center" }}>操作</div></div>
            {recipes.map((recipe) => {
              const partMissing = Boolean(recipe.partId) && !partMap.has(recipe.partId);
              const productMissing = Boolean(recipe.productId) && !productMap.has(recipe.productId);
              return <div key={recipe.id} style={{ ...tableGridStyle, padding: `${spacing(2)} ${spacing(3)}`, borderBottom: `1px solid ${palette.border}`, background: partMissing || productMissing ? "#fff7ed" : palette.surface }}>
                {COLUMNS.map((column) => {
                  if (!column.editable) return <div key={column.key}>{column.key === "partName" ? getPartName(recipe.partId) : recipe[column.key] || "-"}</div>;
                  const datalistId = column.key === "productId" ? "recipe-product-options" : column.key === "partId" ? "recipe-part-options" : undefined;
                  const hasError = (column.key === "partId" && partMissing) || (column.key === "productId" && productMissing);
                  return <input key={column.key} type={column.type || "text"} defaultValue={recipe[column.key] ?? ""} list={datalistId} aria-label={column.label} onBlur={(event) => updateRecipe(recipe, column.key, event.target.value)} style={inputStyle(hasError)} />;
                })}
                <div style={{ display: "flex", justifyContent: "center", gap: spacing(1) }}><button onClick={() => duplicateRecipe(recipe)} style={{ padding: "6px 10px", border: `1px solid ${palette.primaryDark}`, borderRadius: spacing(1.5), background: palette.primarySoft, color: palette.primaryDark, cursor: "pointer" }}>複製</button><button onClick={() => deleteRecipe(recipe)} style={{ padding: "6px 10px", border: `1px solid ${palette.danger}`, borderRadius: spacing(1.5), background: "#fee2e2", color: palette.danger, cursor: "pointer" }}>削除</button></div>
              </div>;
            })}
            {recipes.length === 0 && <div style={{ padding: spacing(5), textAlign: "center", color: palette.textMuted }}>レシピデータがありません。CSV のインポート、または行の追加を行ってください。</div>}
          </div></div>
        </section>
      )}

      {message && (
        <div className="rx-toast" aria-live="polite">
          <span>{message.text}</span>
          {message.undo && <button type="button" onClick={message.undo}>元に戻す</button>}
        </div>
      )}

      <datalist id="recipe-product-options">{productOptions.map((option) => <option key={option} value={option} />)}</datalist>
      <datalist id="recipe-part-options">{partOptions.map((option) => <option key={option} value={option} />)}</datalist>
    </div>
  );
}
