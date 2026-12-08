import type { AgentRun } from './services/api';
import { ROLE_NAMES } from './ui';

/** Agent steps in plain words. The tool name stays available as a tooltip for whoever audits the log. */

type Step = AgentRun['toolEvents'][number];
const SOURCE: Record<string, string> = { pdf_text: 'text in the PDF', ocr: 'OCR', ai_vision: 'ILMU vision', manual_review: 'nothing readable' };
const LANG: Record<string, string> = { en: 'English', ms: 'Bahasa Malaysia', zh: 'Chinese' };
const plural = (n: unknown, one: string, many = one + 's') => `${n} ${Number(n) === 1 ? one : many}`;

export function stepText(step: Step): string {
  const s = step.resultSummary as Record<string, string | number | boolean | undefined>;
  const role = ROLE_NAMES[s.role as keyof typeof ROLE_NAMES]?.toLowerCase() ?? 'document';
  switch (step.tool) {
    case 'read_document()':
      if (step.status === 'failed') return `Could not read the ${role}${s.message ? `: ${s.message}` : ''}`;
      return `Read the ${role} from ${SOURCE[String(s.source)] ?? s.source}: ${plural(s.lineCount, 'line')}${s.needsManualReview ? ', some fields need a check' : ''}`;
    case 'run_three_way_matching()':
      return Number(s.findings) === 0 ? 'Matched every line; nothing differs' : `Matched the lines and found ${plural(s.findings, 'difference')}`;
    case 'retrieve_document_evidence()':
      return `Linked ${s.productKey} to the document lines it was read from`;
    case 'search_delivery_records()':
      return s.inconclusive ? `Looked for other deliveries of ${s.productKey}; found none` : `Found other deliveries of ${s.productKey}`;
    case 'check_purchase_agreement()':
      return `Checked the price agreed on the PO for ${s.productKey}`;
    case 'get_verified_price_history()':
      return `Loaded ${plural(s.approvedObservations, 'approved price')}`;
    case 'compare_prices()':
      return `Recorded ${s.productKey} at RM${s.latest} in the price history`;
    case 'suggest_product_pairings()':
      if (step.status === 'failed') return `ILMU could not suggest pairings${s.message ? `: ${s.message}` : ''}`;
      return `Asked ILMU to pair differently named items: ${plural(s.suggestions, 'suggestion')}`;
    case 'draft_audit_narrative()':
      if (step.status === 'failed') return `ILMU could not draft the explanation${s.message ? `: ${s.message}` : ''}`;
      return `ILMU drafted the explanation and supplier message in ${LANG[String(s.language)] ?? s.language}`;
    case 'write_price_insights()':
      if (step.status === 'failed') return `ILMU could not write purchasing advice${s.message ? `: ${s.message}` : ''}`;
      return `ILMU wrote ${plural(s.items, 'piece')} of purchasing advice from ${plural(s.facts, 'price record')}`;
    default:
      return step.tool.replace('()', '').replace(/_/g, ' ');
  }
}

/** One line for a whole run, for the dashboard. */
export function runSummary(run: AgentRun): string {
  const steps = run.toolEvents;
  const count = (tool: string) => steps.filter((e) => e.tool === tool).length;
  if (run.status === 'failed') return run.errorMessage ?? 'Stopped with an error';
  if (count('read_document()')) return `Read ${plural(count('read_document()'), 'document')}`;
  const match = steps.find((e) => e.tool === 'run_three_way_matching()');
  if (match) return stepText(match);
  if (count('compare_prices()')) return `Added ${plural(count('compare_prices()'), 'approved price')} to the history`;
  return steps.length ? stepText(steps[steps.length - 1]) : 'Started';
}

/** What the agent was asked to do in a run. */
export function taskTitle(run: AgentRun): string {
  const tools = run.toolEvents.map((e) => e.tool);
  if (tools.includes('suggest_product_pairings()')) return 'Pair differently named items';
  if (tools.includes('draft_audit_narrative()')) return 'Draft the supplier message';
  if (tools.includes('write_price_insights()')) return 'Write negotiation advice';
  if (run.taskType === 'document') return 'Read the documents';
  if (run.taskType === 'audit') return 'Match the PO, DO and invoice';
  if (run.taskType === 'intelligence') return 'Record the approved prices';
  return 'Run';
}
