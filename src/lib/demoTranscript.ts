export const DEMO_MEETING_SAMPLE = {
  title: 'Q1 Checkout Redesign & API Migration Review',
  meeting_date: '2026-12-21',
  participants: 'Maya Patel, David Chen, Elena Torres, Sam Brooks',
  transcript: `[00:00:12] Maya Patel: Thanks everyone for joining the Q1 checkout redesign and API migration review. Let's cover three items today: the payment gateway cutover, mobile wallet errors, and the documentation timeline.
[00:01:05] David Chen: On the payment gateway cutover, staging tests passed with 99.94% success across 12,000 synthetic transactions. We still need to decide whether to flip production traffic on January 8 or hold until after the holiday freeze ends on January 15.
[00:02:18] Elena Torres: Holding until January 15 reduces risk significantly. If we do a canary at 10% on January 12 and full cutover on January 15, operations has full staffing to monitor rollback alerts.
[00:02:55] Maya Patel: Agreed. Let's lock in the plan: 10% canary rollout on 2027-01-12 and full production cutover on 2027-01-15.
[00:03:20] David Chen: Confirmed. I will update the release runbook and configure the automated rollback threshold before 2027-01-08.
[00:04:02] Sam Brooks: Great. Regarding the mobile wallet timeout bug on iOS Safari, support logged 18 tickets this week. I'll reproduce the session token issue and ship a patch PR by 2026-12-28.
[00:04:49] Elena Torres: We should also audit the webhook retry queue to make sure duplicate charges cannot occur during network blips. Who can take that on?
[00:05:10] Maya Patel: Nobody has capacity this week, so let's keep that task open and assign it during Monday's standup.
[00:05:38] David Chen: One question we didn't settle yet: should legacy v1 checkout endpoints remain deprecated for 60 days or 90 days after cutover? Enterprise customers have not responded to our email survey.
[00:06:15] Elena Torres: I think 90 days sounds safer for enterprise accounts, though we should wait for legal and account management input before announcing a shutdown date.
[00:06:48] Maya Patel: Good call. We'll leave the deprecation window open for now until enterprise feedback comes in. Also, we should prepare a customer-facing migration FAQ doc, though we haven't set a firm deadline yet. Elena, can you draft the initial FAQ outline?
[00:07:12] Elena Torres: Sure, I'll draft the migration FAQ outline.`,
};

export const DEMO_EVALUATION_SAMPLE = {
  name: 'Q1 Checkout Redesign Benchmark',
  description: 'Clearly labeled sample transcript with manually annotated ground-truth decisions, action items, owners, and deadlines.',
  transcript_text: DEMO_MEETING_SAMPLE.transcript,
  annotations: [
    {
      annotation_type: 'decision' as const,
      title: 'Canary and cutover schedule',
      description: 'Run 10% canary rollout on 2027-01-12 and full production cutover on 2027-01-15.',
      owner: null,
      deadline: null,
      classification: 'explicit',
    },
    {
      annotation_type: 'action_item' as const,
      title: 'Update release runbook and rollback threshold',
      description: 'Update the release runbook and configure the automated rollback threshold.',
      owner: 'David Chen',
      deadline: '2027-01-08',
      classification: 'explicit',
    },
    {
      annotation_type: 'action_item' as const,
      title: 'Patch iOS Safari mobile wallet timeout',
      description: 'Reproduce the session token issue and ship a patch PR for mobile wallet timeouts.',
      owner: 'Sam Brooks',
      deadline: '2026-12-28',
      classification: 'explicit',
    },
    {
      annotation_type: 'action_item' as const,
      title: 'Audit webhook retry queue',
      description: 'Audit the webhook retry queue to prevent duplicate charges during network blips.',
      owner: null,
      deadline: null,
      classification: 'explicit',
    },
    {
      annotation_type: 'action_item' as const,
      title: 'Draft migration FAQ outline',
      description: 'Draft the initial customer-facing migration FAQ outline.',
      owner: 'Elena Torres',
      deadline: null,
      classification: 'explicit',
    },
  ],
};
