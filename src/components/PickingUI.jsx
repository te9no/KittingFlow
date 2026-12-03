import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  db,
  getProgress,
  setProgress,
  getPartsForProduct,
  getProductsWithProgress,
  getProductTemplates,
  createProductInstance,
  PROGRESS_STATE_DONE,
  PROGRESS_STATE_READY
} from "../db";
import { buttonStyles, hoverStyles, createHoverHandlers } from "../styles/buttons";

const STATE_READY = PROGRESS_STATE_READY;
const STATE_WORKING = "進行中";
const STATE_DONE = PROGRESS_STATE_DONE;

const LABEL_PICKING = "ピッキング";
const LABEL_PRODUCT = "製品";
const LABEL_STATE = "状態";
const LABEL_STAGE = "工程";
const LABEL_STOCK = "在庫";
const LABEL_IMAGE_NONE = "画像なし";
const LABEL_RESET = "リセット";
const LABEL_DONE = "完了";
const LABEL_DONE_ALREADY = "完了済み";
const LABEL_NEXT = "次へ ▶";
const LABEL_CREATE_SECTION = "新規製造開始";
const LABEL_CREATE = "登録";
const LABEL_TEMPLATE = "商品テンプレート";
const LABEL_CREATED_ID = "新規Fancy ID";
const LABEL_GENERATE = "自動生成";
const MSG_ALREADY_DONE = "すでに完了済みです";
const MSG_DONE = "✅ すべて完了しました";
const MSG_NEXT = "➡ 次の部品へ";
const MSG_RESET = "リセットしました";
const MSG_NO_RECIPE = "レシピがありません。Recipe.csv を読み込んでください。";
const MSG_NO_ACTIVE = "ピッキング対象がありません。新規製造開始を実行してください。";
const MSG_CREATED = "をピッキング対象に追加しました";
const MSG_TEMPLATE_REQUIRED = "テンプレートを選択してください";
const INITIAL_PROGRESS = { state: STATE_READY, currentIndex: 0 };


export default function PickingUI({ initialProductId = "" }) {
  const [products, setProducts] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [productId, setProductId] = useState("");
  const [selectedTemplate, setSelectedTemplate] = useState("");
  const [generatedFancyId, setGeneratedFancyId] = useState("");
  const [parts, setParts] = useState([]);
  const [progress, setProg] = useState(INITIAL_PROGRESS);
  const [msg, setMsg] = useState("");
  const [showDialog, setShowDialog] = useState(false);

  const loadProductContext = useCallback(async (targetId) => {
    if (!targetId) {
      setParts([]);
      setProg(INITIAL_PROGRESS);
      return;
    }
    const [partsList, progressData] = await Promise.all([
      getPartsForProduct(targetId),
      getProgress(targetId)
    ]);
    setParts(partsList);
    setProg(progressData);
  }, []);

  const refreshProducts = useCallback(async (preferredId) => {
    const [productRows, templateRows] = await Promise.all([
      getProductsWithProgress(),
      getProductTemplates()
    ]);
    const active = productRows.filter(row => row.status !== "template" && row.progress.state !== STATE_DONE);

    setProducts(active);
    setTemplates(templateRows);
    setSelectedTemplate(prev => {
      if (prev && templateRows.some(t => t.internalId === prev)) return prev;
      return templateRows[0]?.internalId ?? "";
    });

    setProductId(prev => {
      const desired = preferredId ?? prev;
      if (desired && active.some(item => item.id === desired)) {
        return desired;
      }
      return active[0]?.id ?? "";
    });

  }, []);

  useEffect(() => {
    refreshProducts(initialProductId || undefined);
  }, [refreshProducts, initialProductId]);

  useEffect(() => {
    loadProductContext(productId);
    setMsg("");
  }, [productId, loadProductContext]);

  const current = parts[progress.currentIndex] ?? null;
  const lastStep = current != null && progress.currentIndex >= parts.length - 1;
  const isCompleted = lastStep && progress.state === STATE_DONE;
  const canProceed = !!current && !isCompleted;
  const canGoBack = !!current && !isCompleted && progress.currentIndex > 0;
  const shortage = !!current && Number(current.stock) < Number(current.qty);

  const buttonLabel = isCompleted ? LABEL_DONE_ALREADY : lastStep ? LABEL_DONE : LABEL_NEXT;
  const primaryStyle = useMemo(() => buttonStyles.primary(canProceed), [canProceed]);
  const primaryHoverHandlers = useMemo(
    () => createHoverHandlers(buttonStyles.primary, hoverStyles.primary, () => canProceed),
    [canProceed]
  );
  const resetStyle = useMemo(() => ({ ...buttonStyles.secondary, marginLeft: 8 }), []);
  const resetHoverHandlers = useMemo(
    () => createHoverHandlers(() => ({ ...buttonStyles.secondary, marginLeft: 8 }), hoverStyles.secondary, true),
    []
  );
  const canCreate = Boolean(selectedTemplate);
  const createButtonStyle = useMemo(() => buttonStyles.primary(canCreate), [canCreate]);
  const createHoverHandlersObj = useMemo(

    () => createHoverHandlers(buttonStyles.primary, hoverStyles.primary, () => canCreate),
    [canCreate]
  );
async function next() {
    if (!current) return;
    if (isCompleted) {
      setMsg(MSG_ALREADY_DONE);
      return;
    }

    const part = await db.parts.get(current.partId);
    if (part) {
      await db.parts.update(part.id, { stock: Number(part.stock) - Number(current.qty) });
    }

    const reachedEnd = progress.currentIndex >= parts.length - 1;
    const nextIndex = reachedEnd ? progress.currentIndex : progress.currentIndex + 1;
    const nextState = reachedEnd ? STATE_DONE : STATE_WORKING;

    await setProgress(productId, { state: nextState, currentIndex: nextIndex });
    setMsg(reachedEnd ? MSG_DONE : MSG_NEXT);

    await loadProductContext(productId);
    if (reachedEnd) {
      await refreshProducts();
      setShowDialog(true);
    }
  }

  async function prev() {
    if (!canGoBack) return;
    const index = progress.currentIndex - 1;
    const target = parts[index];
    const part = await db.parts.get(target.partId);
    if (part) {
      await db.parts.update(part.id, { stock: Number(part.stock) + Number(target.qty) });
    }
    await setProgress(productId, { state: index === 0 ? STATE_READY : STATE_WORKING, currentIndex: index });
    setMsg(`「${target.name}」に戻しました（在庫を ${target.qty} 個戻しました）`);
    await loadProductContext(productId);
  }

  async function resetFlow() {
    if (!productId) return;
    if (progress.currentIndex > 0 && !window.confirm("この製品のピッキングを最初からやり直しますか？\n（減算済みの在庫数は元に戻りません）")) return;
    await setProgress(productId, { state: STATE_READY, currentIndex: 0 });
    setMsg(MSG_RESET);
    await loadProductContext(productId);
    await refreshProducts(productId);
  }

  async function createNewProduction() {
    if (!canCreate) {
      setMsg(MSG_TEMPLATE_REQUIRED);
      return;
    }
    try {
      const result = await createProductInstance({ internalId: selectedTemplate });
      setMsg(`${result.name} (${result.id}) ${MSG_CREATED}`);
      setGeneratedFancyId(result.id);
      await refreshProducts(result.id);
    } catch (e) {
      setMsg(e.message || "作成に失敗しました");
    }
  }

  const visibleStep = current ? Math.min(progress.currentIndex + 1, parts.length) : 0;
  const pickedCount = isCompleted ? parts.length : Math.min(progress.currentIndex, parts.length);
  const completionPercent = parts.length ? Math.round((pickedCount / parts.length) * 100) : 0;

  return (
    <div className="mobile-page picking-page" style={{ maxWidth: 680, margin: "0 auto", padding: "16px" }}>
      <header className="picking-heading">
        <span>FIELD MODE</span>
        <h2>{LABEL_PICKING}</h2>
        <p>表示された部品を取り出し、完了したら大きなボタンをタップします。</p>
      </header>

      <section className="picking-selector">
        <label htmlFor="picking-product">作業対象</label>
        <select id="picking-product" className="picking-product-select" value={productId} onChange={(event) => setProductId(event.target.value)}>
          {products.length === 0 && <option value="">対象製品なし</option>}
          {products.map((product) => (
            <option key={product.id} value={product.id}>{`${product.id} - ${product.name}`}</option>
          ))}
        </select>
      </section>

      {!productId ? (
        <div className="picking-empty-state"><span aria-hidden="true">＋</span><strong>作業対象がありません</strong><p>{MSG_NO_ACTIVE}</p></div>
      ) : !current ? (
        <div className="picking-empty-state"><span aria-hidden="true">!</span><strong>レシピが未登録です</strong><p>{MSG_NO_RECIPE}</p></div>
      ) : (
        <article className="picking-work-card">
          <div className="picking-progress-head">
            <div><span>{LABEL_STATE}</span><strong>{progress.state}</strong></div>
            <div><span>{LABEL_STAGE}</span><strong>{visibleStep} / {parts.length}</strong></div>
          </div>
          <div className="picking-progress-track" aria-label={`進捗 ${completionPercent}%`}>
            <span style={{ width: `${completionPercent}%` }} />
          </div>

          <div className="picking-part-visual">
            {current.imageUrl ? (
              <img src={current.imageUrl} alt={current.name} />
            ) : (
              <div className="picking-image-placeholder"><span aria-hidden="true">◇</span>{LABEL_IMAGE_NONE}</div>
            )}
            <span className="picking-step-chip">STEP {visibleStep}</span>
          </div>

          <div className="picking-part-info">
            <span className="picking-part-id">{current.partId}</span>
            <h3>{current.name}</h3>
            <div className="picking-quantity"><span>必要数</span><strong>{current.qty}</strong><small>個</small></div>
            <div className={`picking-stock${shortage ? " picking-stock--short" : ""}`}><span>{LABEL_STOCK}</span><strong>{current.stock}</strong>{shortage && <em>在庫不足</em>}</div>
          </div>

          <div className="picking-actions">
            <button className="picking-next-button" onClick={next} style={primaryStyle} {...primaryHoverHandlers} disabled={!canProceed}>
              <span>{lastStep ? "この製品を" : "この部品を"}</span>
              <strong>{buttonLabel}</strong>
            </button>
            <button className="picking-back-button" onClick={prev} disabled={!canGoBack}>◀ 1つ戻す</button>
            <button className="picking-reset-button" onClick={resetFlow} style={resetStyle} {...resetHoverHandlers}>{LABEL_RESET}</button>
          </div>
          {msg && <div className="picking-message" role="status">{msg}</div>}
        </article>
      )}

      {productId && parts.length > 0 && (
        <details className="picking-create-panel picking-steps">
          <summary><span>≡</span>部品リスト（{parts.length} 点）</summary>
          <ol>
            {parts.map((part, index) => {
              const done = isCompleted || index < progress.currentIndex;
              const active = !done && index === progress.currentIndex;
              return (
                <li key={part.id ?? `${part.partId}-${index}`} className={done ? "is-done" : active ? "is-current" : undefined} aria-current={active ? "step" : undefined}>
                  <i aria-hidden="true">{done ? "✓" : index + 1}</i>
                  <span><b>{part.name}</b><small>{part.partId}</small></span>
                  <em>× {part.qty}</em>
                </li>
              );
            })}
          </ol>
        </details>
      )}

      {templates.length > 0 && (
        <details className="picking-create-panel" open={products.length === 0 || undefined}>
          <summary><span>＋</span>{LABEL_CREATE_SECTION}</summary>
          <div className="picking-create-panel__body">
            <label>
              <span>{LABEL_TEMPLATE}</span>
              <select value={selectedTemplate} onChange={(event) => setSelectedTemplate(event.target.value)}>
                {templates.map((template) => (
                  <option key={template.internalId} value={template.internalId}>{`${template.internalId} - ${template.name}`}</option>
                ))}
              </select>
            </label>
            <label>
              <span>{LABEL_CREATED_ID}</span>
              <input value={generatedFancyId} readOnly placeholder="登録時に自動生成" />
            </label>
            <button onClick={createNewProduction} disabled={!canCreate} style={createButtonStyle} {...createHoverHandlersObj}>{LABEL_CREATE}</button>
          </div>
        </details>
      )}
      {showDialog && (
        <div className="app-modal-overlay picking-complete-overlay">
          <div className="app-modal picking-complete-modal" role="dialog" aria-modal="true" aria-labelledby="picking-complete-title">
            <span className="picking-complete-icon" aria-hidden="true">✓</span>
            <h3 id="picking-complete-title">ピッキング完了</h3>
            <p>すべての部品を処理しました。お疲れさまでした。</p>
            <button onClick={() => setShowDialog(false)}>閉じる</button>
          </div>
        </div>
      )}
    </div>
  );
}
