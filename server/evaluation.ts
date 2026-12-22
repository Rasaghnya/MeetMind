export interface GroundTruthItem {
  id: number;
  annotation_type: 'decision' | 'action_item';
  title: string;
  description: string;
  owner: string | null;
  deadline: string | null;
  classification: string;
}

export interface PredictedDecisionItem {
  description: string;
  classification: string;
  speaker: string | null;
  evidence: string | null;
}

export interface PredictedActionItem {
  title: string;
  description: string;
  owner: string | null;
  deadline: string | null;
  priority: string;
  classification: string;
  evidence: string | null;
}

export interface CategoryMetrics {
  tp: number;
  fp: number;
  fn: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
  ground_truth_count: number;
  predicted_count: number;
}

export interface ComparisonEntry {
  status: 'tp' | 'fp' | 'fn';
  category: 'decision' | 'action_item';
  expected_text: string | null;
  predicted_text: string | null;
  expected_owner: string | null;
  predicted_owner: string | null;
  owner_match: boolean | null;
  expected_deadline: string | null;
  predicted_deadline: string | null;
  deadline_match: boolean | null;
  similarity: number;
}

export interface EvaluationResult {
  decisions: CategoryMetrics;
  action_items: CategoryMetrics;
  owners: CategoryMetrics;
  deadlines: CategoryMetrics;
  overall: CategoryMetrics;
  comparisons: ComparisonEntry[];
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'are', 'was', 'were', 'from',
  'will', 'can', 'has', 'have', 'had', 'not', 'but', 'our', 'your', 'about',
  'into', 'they', 'them', 'then', 'also', 'just', 'been', 'should', 'would',
  'could', 'team', 'meeting', 'decided', 'decision', 'agreed', 'action', 'item',
  'task', 'need', 'needs', 'make', 'sure', 'get', 'set', 'all', 'before', 'after',
]);

function normalize(text: string | null | undefined): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getTokens(text: string): Set<string> {
  return new Set(
    normalize(text)
      .split(' ')
      .filter((t) => t.length > 2 && !STOP_WORDS.has(t))
  );
}

export function textSimilarity(a: string, b: string): number {
  const normA = normalize(a);
  const normB = normalize(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;
  if (normA.includes(normB) || normB.includes(normA)) {
    const shorter = Math.min(normA.length, normB.length);
    const longer = Math.max(normA.length, normB.length);
    return shorter / longer >= 0.45 ? 0.85 : 0.65;
  }

  const tokensA = getTokens(a);
  const tokensB = getTokens(b);
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let intersection = 0;
  for (const tok of tokensA) {
    if (tokensB.has(tok)) intersection += 1;
  }
  const union = new Set([...tokensA, ...tokensB]).size;
  const jaccard = union > 0 ? intersection / union : 0;
  const overlapCoeff = intersection / Math.min(tokensA.size, tokensB.size);
  return Math.max(jaccard, overlapCoeff * 0.72);
}

function computeMetrics(tp: number, fp: number, fn: number, gtCount: number, predCount: number): CategoryMetrics {
  const precisionDenom = tp + fp;
  const recallDenom = tp + fn;
  const precision = precisionDenom > 0 ? round4(tp / precisionDenom) : null;
  const recall = recallDenom > 0 ? round4(tp / recallDenom) : null;
  const f1 =
    precision !== null && recall !== null && precision + recall > 0
      ? round4((2 * precision * recall) / (precision + recall))
      : null;

  return {
    tp,
    fp,
    fn,
    precision,
    recall,
    f1,
    ground_truth_count: gtCount,
    predicted_count: predCount,
  };
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function cleanFieldValue(val: string | null | undefined): string | null {
  if (!val) return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  if (/^(unassigned|not specified|none|null|n\/a|unknown|tbd)$/i.test(trimmed)) return null;
  return trimmed;
}

function valuesMatch(expected: string | null, predicted: string | null): boolean {
  const exp = normalize(expected);
  const pred = normalize(predicted);
  if (!exp || !pred) return false;
  if (exp === pred) return true;
  if (exp.includes(pred) || pred.includes(exp)) return true;
  const expTokens = getTokens(exp);
  const predTokens = getTokens(pred);
  if (expTokens.size === 0 || predTokens.size === 0) return false;
  let shared = 0;
  for (const t of expTokens) {
    if (predTokens.has(t)) shared += 1;
  }
  return shared / Math.min(expTokens.size, predTokens.size) >= 0.7;
}

export function evaluatePredictions(
  groundTruth: GroundTruthItem[],
  predictedDecisions: PredictedDecisionItem[],
  predictedActionItems: PredictedActionItem[],
  matchThreshold = 0.38
): EvaluationResult {
  const gtDecisions = groundTruth.filter((g) => g.annotation_type === 'decision');
  const gtActions = groundTruth.filter((g) => g.annotation_type === 'action_item');
  const predExplicitDecisions = predictedDecisions.filter(
    (d) => d.classification === 'explicit'
  );

  const comparisons: ComparisonEntry[] = [];

  // 1. Greedy optimal matching for Decisions
  const decisionPairs: { gtIdx: number; predIdx: number; sim: number }[] = [];
  gtDecisions.forEach((gt, gtIdx) => {
    predExplicitDecisions.forEach((pred, predIdx) => {
      const sim = textSimilarity(gt.description, pred.description);
      if (sim >= matchThreshold) {
        decisionPairs.push({ gtIdx, predIdx, sim });
      }
    });
  });
  decisionPairs.sort((a, b) => b.sim - a.sim);

  const matchedGtDecisions = new Set<number>();
  const matchedPredDecisions = new Set<number>();
  let dTp = 0;
  for (const pair of decisionPairs) {
    if (matchedGtDecisions.has(pair.gtIdx) || matchedPredDecisions.has(pair.predIdx)) continue;
    matchedGtDecisions.add(pair.gtIdx);
    matchedPredDecisions.add(pair.predIdx);
    dTp += 1;
    comparisons.push({
      status: 'tp',
      category: 'decision',
      expected_text: gtDecisions[pair.gtIdx].description,
      predicted_text: predExplicitDecisions[pair.predIdx].description,
      expected_owner: null,
      predicted_owner: null,
      owner_match: null,
      expected_deadline: null,
      predicted_deadline: null,
      deadline_match: null,
      similarity: round4(pair.sim),
    });
  }
  const dFp = predExplicitDecisions.length - matchedPredDecisions.size;
  const dFn = gtDecisions.length - matchedGtDecisions.size;

  gtDecisions.forEach((gt, idx) => {
    if (!matchedGtDecisions.has(idx)) {
      comparisons.push({
        status: 'fn',
        category: 'decision',
        expected_text: gt.description,
        predicted_text: null,
        expected_owner: null,
        predicted_owner: null,
        owner_match: null,
        expected_deadline: null,
        predicted_deadline: null,
        deadline_match: null,
        similarity: 0,
      });
    }
  });
  predExplicitDecisions.forEach((pred, idx) => {
    if (!matchedPredDecisions.has(idx)) {
      comparisons.push({
        status: 'fp',
        category: 'decision',
        expected_text: null,
        predicted_text: pred.description,
        expected_owner: null,
        predicted_owner: null,
        owner_match: null,
        expected_deadline: null,
        predicted_deadline: null,
        deadline_match: null,
        similarity: 0,
      });
    }
  });

  // 2. Greedy optimal matching for Action Items (+ Owners & Deadlines)
  const actionPairs: { gtIdx: number; predIdx: number; sim: number }[] = [];
  gtActions.forEach((gt, gtIdx) => {
    const gtText = `${gt.title} ${gt.description}`.trim();
    predictedActionItems.forEach((pred, predIdx) => {
      const predText = `${pred.title} ${pred.description}`.trim();
      const sim = Math.max(
        textSimilarity(gtText, predText),
        textSimilarity(gt.title || gt.description, pred.title || pred.description)
      );
      if (sim >= matchThreshold) {
        actionPairs.push({ gtIdx, predIdx, sim });
      }
    });
  });
  actionPairs.sort((a, b) => b.sim - a.sim);

  const matchedGtActions = new Set<number>();
  const matchedPredActions = new Set<number>();
  let aTp = 0;
  let oTp = 0;
  let oFp = 0;
  let oFn = 0;
  let dlTp = 0;
  let dlFp = 0;
  let dlFn = 0;

  let ownerGtCount = 0;
  let ownerPredCount = 0;
  let deadlineGtCount = 0;
  let deadlinePredCount = 0;

  for (const gt of gtActions) {
    if (cleanFieldValue(gt.owner)) ownerGtCount += 1;
    if (cleanFieldValue(gt.deadline)) deadlineGtCount += 1;
  }
  for (const pred of predictedActionItems) {
    if (cleanFieldValue(pred.owner)) ownerPredCount += 1;
    if (cleanFieldValue(pred.deadline)) deadlinePredCount += 1;
  }

  for (const pair of actionPairs) {
    if (matchedGtActions.has(pair.gtIdx) || matchedPredActions.has(pair.predIdx)) continue;
    matchedGtActions.add(pair.gtIdx);
    matchedPredActions.add(pair.predIdx);
    aTp += 1;

    const gt = gtActions[pair.gtIdx];
    const pred = predictedActionItems[pair.predIdx];
    const expOwner = cleanFieldValue(gt.owner);
    const predOwner = cleanFieldValue(pred.owner);
    const expDeadline = cleanFieldValue(gt.deadline);
    const predDeadline = cleanFieldValue(pred.deadline);

    let ownerMatch: boolean | null = null;
    if (expOwner && predOwner) {
      if (valuesMatch(expOwner, predOwner)) {
        oTp += 1;
        ownerMatch = true;
      } else {
        oFp += 1;
        oFn += 1;
        ownerMatch = false;
      }
    } else if (expOwner && !predOwner) {
      oFn += 1;
      ownerMatch = false;
    } else if (!expOwner && predOwner) {
      oFp += 1;
      ownerMatch = false;
    }

    let deadlineMatch: boolean | null = null;
    if (expDeadline && predDeadline) {
      if (valuesMatch(expDeadline, predDeadline)) {
        dlTp += 1;
        deadlineMatch = true;
      } else {
        dlFp += 1;
        dlFn += 1;
        deadlineMatch = false;
      }
    } else if (expDeadline && !predDeadline) {
      dlFn += 1;
      deadlineMatch = false;
    } else if (!expDeadline && predDeadline) {
      dlFp += 1;
      deadlineMatch = false;
    }

    comparisons.push({
      status: 'tp',
      category: 'action_item',
      expected_text: gt.title ? `${gt.title}: ${gt.description}` : gt.description,
      predicted_text: pred.title ? `${pred.title}: ${pred.description}` : pred.description,
      expected_owner: expOwner,
      predicted_owner: predOwner,
      owner_match: ownerMatch,
      expected_deadline: expDeadline,
      predicted_deadline: predDeadline,
      deadline_match: deadlineMatch,
      similarity: round4(pair.sim),
    });
  }

  gtActions.forEach((gt, idx) => {
    if (!matchedGtActions.has(idx)) {
      const expOwner = cleanFieldValue(gt.owner);
      const expDeadline = cleanFieldValue(gt.deadline);
      if (expOwner) oFn += 1;
      if (expDeadline) dlFn += 1;
      comparisons.push({
        status: 'fn',
        category: 'action_item',
        expected_text: gt.title ? `${gt.title}: ${gt.description}` : gt.description,
        predicted_text: null,
        expected_owner: expOwner,
        predicted_owner: null,
        owner_match: expOwner ? false : null,
        expected_deadline: expDeadline,
        predicted_deadline: null,
        deadline_match: expDeadline ? false : null,
        similarity: 0,
      });
    }
  });

  predictedActionItems.forEach((pred, idx) => {
    if (!matchedPredActions.has(idx)) {
      const predOwner = cleanFieldValue(pred.owner);
      const predDeadline = cleanFieldValue(pred.deadline);
      if (predOwner) oFp += 1;
      if (predDeadline) dlFp += 1;
      comparisons.push({
        status: 'fp',
        category: 'action_item',
        expected_text: null,
        predicted_text: pred.title ? `${pred.title}: ${pred.description}` : pred.description,
        expected_owner: null,
        predicted_owner: predOwner,
        owner_match: predOwner ? false : null,
        expected_deadline: null,
        predicted_deadline: predDeadline,
        deadline_match: predDeadline ? false : null,
        similarity: 0,
      });
    }
  });

  const aFp = predictedActionItems.length - matchedPredActions.size;
  const aFn = gtActions.length - matchedGtActions.size;

  const decisionsMetrics = computeMetrics(dTp, dFp, dFn, gtDecisions.length, predExplicitDecisions.length);
  const actionsMetrics = computeMetrics(aTp, aFp, aFn, gtActions.length, predictedActionItems.length);
  const ownersMetrics = computeMetrics(oTp, oFp, oFn, ownerGtCount, ownerPredCount);
  const deadlinesMetrics = computeMetrics(dlTp, dlFp, dlFn, deadlineGtCount, deadlinePredCount);
  const overallMetrics = computeMetrics(
    dTp + aTp + oTp + dlTp,
    dFp + aFp + oFp + dlFp,
    dFn + aFn + oFn + dlFn,
    gtDecisions.length + gtActions.length + ownerGtCount + deadlineGtCount,
    predExplicitDecisions.length + predictedActionItems.length + ownerPredCount + deadlinePredCount
  );

  return {
    decisions: decisionsMetrics,
    action_items: actionsMetrics,
    owners: ownersMetrics,
    deadlines: deadlinesMetrics,
    overall: overallMetrics,
    comparisons,
  };
}
