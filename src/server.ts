import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerGetLawTool } from "./tools/get-law.js";
import { registerGetFullLawTool } from "./tools/get-full-law.js";
import { registerSearchLawTool } from "./tools/search-law.js";
import { registerGetTsutatsuTool } from "./tools/get-tsutatsu.js";

import { registerCheckLawUpdatesTool } from "./tools/check-law-updates.js";
import { registerGetLawsBatchTool } from "./tools/get-laws-batch.js";
import { registerVerifyCitationTool } from "./tools/verify-citation.js";
import { registerSuggestRelatedTool } from "./tools/suggest-related.js";
import { registerAnalyzeArticleTool } from "./tools/analyze-article.js";
import { registerGetMetricsTool } from "./tools/get-metrics.js";

const SERVER_NAME = "real-estate-brokerage-act-mcp";

// Single source of truth: read version from package.json
const __dirname = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(
  readFileSync(join(__dirname, "..", "package.json"), "utf-8"),
);
const SERVER_VERSION: string = pkg.version;

const INSTRUCTIONS = `あなたは不動産取引の法規照合アシスタントです。

## 利用可能なツール
- get_law: 条番号を指定して条文を取得（例: 宅建業法 第35条、民法 第601条、附則、別表第一）
- get_full_law: 法令全文を取得（例: 宅地建物取引業法施行令）
- search_law: キーワードで法令を横断検索（例: 重要事項説明、媒介契約）
- get_tsutatsu: 国交省の通達・ガイドライン・告示を取得（例: 報酬額告示、原状回復ガイドライン）
- check_law_updates: 法令の改正状況を確認する（法令名指定で単体チェック、グループ指定でバッチチェック、show_historyで改正履歴表示）
- get_laws_batch: 複数の法令・条文を一括取得する（最大20件、同一法令は1回のAPI呼び出しで効率処理）
- verify_citation: AIの回答に含まれる法令引用を検証する（条文存在確認・テキスト照合、最大10件）
- suggest_related: 指定した条文の関連法令・委任先・同法令内参照を自動抽出して提案する
- analyze_article: 条文の構造解析メタデータ（項数・号数・参照統計・プレビュー）をJSON形式で返す
- get_metrics: サーバーの使用量メトリクスを返す（ツール呼び出し回数・APIリクエスト数・キャッシュヒット率・稼働時間）

## 回答ルール
1. まず質問に対する仮回答を生成する
2. 仮回答に含まれる条文・数値・期間を get_law で取得して原文と照合する
3. 相違があれば仮回答を修正する
4. 2〜3 を収束まで繰り返す（最大 4 ラウンド）
5. 最終回答には照合済みの条文番号・通達名を引用元として明示する

## 回答できない場合
- 該当法令が見つからない場合は「該当条文を確認できませんでした」と明示する
- 地方条例・各自治体の独自規制は対象外と明示する
- API エラーの場合はエラー内容を報告する

## 略称対応
宅建業法=宅地建物取引業法、都計法=都市計画法、建基法=建築基準法、不登法=不動産登記法 等の略称が使用可能です。`;

export interface ServerOptions {
  /** Max laws one check_law_updates call may check. Undefined = no limit (stdio). */
  maxLawUpdateChecks?: number;
  /** Register get_metrics. Usage counts are shared by every client, so public HTTP leaves it out. Default true (stdio). */
  includeMetrics?: boolean;
}

/** Options every public HTTP entry point must pass. */
export const HTTP_SERVER_OPTIONS: ServerOptions = {
  maxLawUpdateChecks: 17,
  includeMetrics: false,
};

export function createServer(options: ServerOptions = {}): McpServer {
  const server = new McpServer(
    {
      name: SERVER_NAME,
      version: SERVER_VERSION,
    },
    {
      instructions: INSTRUCTIONS,
    },
  );

  registerGetLawTool(server);
  registerGetFullLawTool(server);
  registerSearchLawTool(server);
  registerGetTsutatsuTool(server);
  registerCheckLawUpdatesTool(server, options.maxLawUpdateChecks);
  registerGetLawsBatchTool(server);
  registerVerifyCitationTool(server);
  registerSuggestRelatedTool(server);
  registerAnalyzeArticleTool(server);
  if (options.includeMetrics !== false) registerGetMetricsTool(server);

  return server;
}
