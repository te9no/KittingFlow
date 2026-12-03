import React, { useEffect, useMemo, useRef, useState } from "react";
import { exportAllCSV, importCSV } from "../csv";
import { buttonStyles, hoverStyles, createHoverHandlers } from "../styles/buttons";
import {
  applyDatasetToDB,
  collectDatasetFromDB,
  loadDatasetFromGist,
  saveDatasetToGist
} from "../gist";
import { card, layout, palette, spacing, typography } from "../styles/theme";

const IMPORT_TARGETS = [
  { key: "parts", file: "Parts.csv", title: "部品", note: "部品ID・名称・在庫など" },
  { key: "recipes", file: "Recipe.csv", title: "レシピ", note: "製品ごとの必要部品と数量" },
  { key: "products", file: "Products.csv", title: "製品", note: "製品IDとテンプレート" },
  { key: "progress", file: "Progress.csv", title: "進捗", note: "ピッキングの進み具合" }
];

const LABELS = {
  parts: "Parts.csv",
  recipes: "Recipe.csv",
  products: "Products.csv",
  progress: "Progress.csv"
};

export default function ImportExportPanel() {
  const partsRef = useRef();
  const recipesRef = useRef();
  const productsRef = useRef();
  const progressRef = useRef();
  const refs = { parts: partsRef, recipes: recipesRef, products: productsRef, progress: progressRef };
  const [message, setMessage] = useState("");
  const [gistId, setGistId] = useState(() => localStorage.getItem("kittingflow_gist_id") ?? "");
  const [gistToken, setGistToken] = useState(() => localStorage.getItem("kittingflow_gist_token") ?? "");
  const [gistLoading, setGistLoading] = useState(false);

  const exportHoverHandlers = useMemo(
    () => createHoverHandlers(buttonStyles.primary, hoverStyles.primary, true),
    []
  );

  const canImportGist = useMemo(() => Boolean(gistId) && !gistLoading, [gistId, gistLoading]);
  const canExportGist = useMemo(
    () => Boolean(gistId && gistToken) && !gistLoading,
    [gistId, gistToken, gistLoading]
  );

  const gistImportHover = useMemo(
    () => createHoverHandlers(buttonStyles.primary, hoverStyles.primary, () => canImportGist),
    [canImportGist]
  );
  const gistExportHover = useMemo(
    () => createHoverHandlers(buttonStyles.primary, hoverStyles.primary, () => canExportGist),
    [canExportGist]
  );
  const gistOpenHover = useMemo(
    () => createHoverHandlers(() => buttonStyles.secondary, hoverStyles.secondary, true),
    []
  );

  useEffect(() => {
    localStorage.setItem("kittingflow_gist_id", gistId);
  }, [gistId]);

  useEffect(() => {
    if (gistToken) {
      localStorage.setItem("kittingflow_gist_token", gistToken);
    } else {
      localStorage.removeItem("kittingflow_gist_token");
    }
  }, [gistToken]);

  async function handle(ref, target) {
    const file = ref.current?.files?.[0];
    if (!file) return;
    const title = IMPORT_TARGETS.find((item) => item.key === target)?.title || target;
    if (!window.confirm(`現在の「${title}」データをすべて「${file.name}」の内容に置き換えます。よろしいですか？`)) {
      if (ref.current) ref.current.value = "";
      return;
    }
    try {
      await importCSV(file, target);
      setMessage(`✅ ${LABELS[target] || target} を取り込みました`);
    } catch (error) {
      console.error(error);
      setMessage(`⚠️ 取り込みに失敗しました: ${error.message}`);
    } finally {
      if (ref.current) ref.current.value = "";
    }
  }

  async function importFromGist() {
    if (!gistId) {
      setMessage("⚠️ Gist ID を入力してください");
      return;
    }
    if (!window.confirm("このブラウザのデータを Gist の内容ですべて置き換えます。よろしいですか？")) return;
    setGistLoading(true);
    setMessage("⌛ Gist からデータを取得しています…");
    try {
      const dataset = await loadDatasetFromGist(gistId.trim(), gistToken.trim() || undefined);
      await applyDatasetToDB(dataset);
      setMessage("✅ Gist からデータベースへ読み込みました");
    } catch (error) {
      console.error(error);
      setMessage(`⚠️ Gist からの読み込みに失敗しました: ${error.message}`);
    } finally {
      setGistLoading(false);
    }
  }

  async function exportToGist() {
    if (!gistId) {
      setMessage("⚠️ Gist ID を入力してください");
      return;
    }
    if (!gistToken) {
      setMessage("⚠️ Gist に書き込むにはトークンが必要です");
      return;
    }
    setGistLoading(true);
    setMessage("⌛ Gist へデータを書き出しています…");
    try {
      const dataset = await collectDatasetFromDB();
      await saveDatasetToGist(gistId.trim(), gistToken.trim(), dataset);
      setMessage("✅ データを Gist に書き出しました");
    } catch (error) {
      console.error(error);
      setMessage(`⚠️ Gist への書き出しに失敗しました: ${error.message}`);
    } finally {
      setGistLoading(false);
    }
  }

  return (
    <div className="mobile-page import-export-page" style={{ maxWidth: layout.maxWidth, margin: "0 auto", padding: `${spacing(4)} 0` }}>
      <h3 style={{ marginBottom: spacing(3), fontWeight: typography.headingWeight }}>データ入出力</h3>
      {message && <div className={`data-message${message.startsWith("⚠") ? " data-message--error" : ""}`} aria-live="polite">{message}</div>}
      <div className="data-grid" style={{ display: "grid", gridTemplateColumns: "1fr", gap: spacing(3) }}>
        <div className="data-card" style={card()}>
          <b>CSVインポート（KittingFlow v1.0 形式）</b>
          <p style={{ margin: `${spacing(2)} 0`, color: palette.textMuted }}>
            ファイルを選ぶと、その種類のデータが丸ごと置き換わります（実行前に確認が出ます）。
          </p>
          <div className="data-import-list">
            {IMPORT_TARGETS.map((item) => (
              <label className="data-import-row" key={item.key}>
                <span><b>{item.title}</b><small>{item.file} — {item.note}</small></span>
                <input type="file" accept=".csv" ref={refs[item.key]} onChange={() => handle(refs[item.key], item.key)} />
              </label>
            ))}
          </div>
          <p style={{ color: palette.textMuted, fontSize: typography.size.sm, marginTop: spacing(2) }}>
            ※ 列名は英語・日本語どちらでも構いません（例: Part ID / 部品ID など）。
          </p>
        </div>

        <div className="data-card" style={card()}>
          <b>CSVエクスポート</b>
          <p style={{ margin: `${spacing(2)} 0`, color: palette.textMuted }}>
            現在のDB内容を4つのCSV（Parts / Recipe / Products / Progress）で保存します。
          </p>
          <button onClick={exportAllCSV} style={buttonStyles.primary()} {...exportHoverHandlers}>
            CSVを書き出す
          </button>
        </div>

        <div className="data-card" style={card()}>
          <b>GitHub Gist と同期</b>
          <p style={{ margin: `${spacing(2)} 0`, color: palette.textMuted }}>
            CSVの代わりに GitHub Gist をバックアップ先として使用できます。データは JSON ファイル（parts.json など）として保存されます。
          </p>
          <div style={{ display: "grid", gap: spacing(2) }}>
            <label style={{ display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
              Gist ID
              <input
                value={gistId}
                onChange={(event) => setGistId(event.target.value)}
                placeholder="例: abcd1234ef5678901234"
                style={{ marginTop: spacing(1), width: "100%", boxSizing: "border-box", padding: "6px 8px" }}
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
              個人アクセストークン（書き込み時に必要）
              <input
                value={gistToken}
                onChange={(event) => setGistToken(event.target.value)}
                placeholder="github_pat_..."
                type="password"
                style={{ marginTop: spacing(1), width: "100%", boxSizing: "border-box", padding: "6px 8px" }}
              />
            </label>
            <div className="data-actions" style={{ display: "flex", gap: spacing(3), flexWrap: "wrap" }}>
              <button
                onClick={importFromGist}
                disabled={!canImportGist}
                style={buttonStyles.primary(canImportGist)}
                {...gistImportHover}
              >
                Gistから読み込み
              </button>
              <button
                onClick={exportToGist}
                disabled={!canExportGist}
                style={buttonStyles.primary(canExportGist)}
                {...gistExportHover}
              >
                Gistへ書き出し
              </button>
              <button
                onClick={() => {
                  if (!gistId) return;
                  window.open(`https://gist.github.com/${gistId}`, "_blank", "noopener");
                }}
                disabled={!gistId}
                style={{ ...buttonStyles.secondary, minWidth: 120 }}
                {...gistOpenHover}
              >
                Gistを開く
              </button>
            </div>
            <p style={{ color: palette.textMuted, fontSize: typography.size.sm }}>
              トークンはブラウザのローカルストレージに平文で保存されます。共有PCをご利用の際は利用後に削除してください。
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
