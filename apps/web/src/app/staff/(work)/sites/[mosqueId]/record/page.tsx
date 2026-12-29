'use client';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ROLES, type AuditAction, type Role } from '@mosque/domain';
import { ROLE_TEXT } from '@/components/staff/access';
import { Empty, Loaded, More, PageHead } from '@/components/staff/kit';
import { useSite } from '@/components/staff/shell';
import { api, ask, type Shape } from '@/lib/staff-api';
import { momentText, shortDate } from '@/lib/staff-time';

const ACTIONS: Record<AuditAction, string> = {
  'draft.submitted': 'Prepared times',
  'draft.imported': 'Prepared times from a file',
  'day.published': 'Approved the times',
  'day.withdrawn': 'Approved taking the times down',
  'draft.rejected': 'Sent a draft back',
  'draft.taken_back': 'Took their own draft back',
  'notice.drafted': 'Wrote a notice',
  'notice.text_saved': 'Changed the text of a notice',
  'notice.approved': 'Approved a notice',
  'notice.withdrawn': 'Took a notice down',
  'invitation.created': 'Invited someone',
  'invitation.cancelled': 'Cancelled an invitation',
  'invitation.accepted': 'Accepted an invitation',
  'grant.revoked': 'Removed access',
  'grant.replaced': 'Renewed access',
  'operator.created': 'Added the operator',
  'operator.verified': 'Checked the operator',
  'operator.suspended': 'Suspended the operator',
  'site.created': 'Added this mosque',
  'site.listed': 'Listed this mosque',
  'site.suspended': 'Suspended this mosque',
  'site.profile_changed': 'Changed the mosque’s details',
  'site.logo_changed': 'Showed a new logo',
  'site.logo_removed': 'Stopped showing the logo',
  'site.restored': 'Brought lost records back from a backup',
  'record.erased': 'Erased a record because someone asked for it',
  'event.drafted': 'Prepared an event',
  'event.saved': 'Changed an event before approval',
  'event.approved': 'Approved an event',
  'event.dropped': 'Gave up an event draft',
  'event.date_cancelled': 'Cancelled dates of an event',
  'booking.made': 'Booked for someone at the office',
  'booking.accepted': 'Took a held place for someone',
  'booking.cancelled': 'Cancelled a booking for someone',
  'shift.created': 'Asked for help with a shift',
  'shift.called': 'Asked again about a gap',
  'shift.cancelled': 'Cancelled a shift',
  'shift.helper_decided': 'Answered an offer of help',
  'room.added': 'Added a room',
  'room.changed': 'Changed a room',
  'room.closed': 'Closed a room',
  'room.opened': 'Opened a room again',
  'room.asked': 'Asked for a room',
  'room.decided': 'Answered a request for a room',
  'charity.prepared': 'Entered the charity’s accounts',
  'charity.decided': 'Checked the charity’s accounts',
  'fund.prepared': 'Prepared a fund',
  'fund.decided': 'Checked a fund',
  'fund.closed': 'Closed a fund',
  'campaign.prepared': 'Prepared a campaign',
  'campaign.decided': 'Checked a campaign',
  'campaign.stopped': 'Stopped a campaign',
  'entry.prepared': 'Prepared an entry for the book',
  'entry.decided': 'Checked an entry for the book',
  'payment.explained': 'Explained a message from the payment company',
  'declaration.opened': 'Looked at who gave a Gift Aid declaration',
  'declaration.withdrawn': 'Recorded that a Gift Aid declaration was withdrawn',
  'claim.prepared': 'Prepared a Gift Aid claim',
  'claim.opened': 'Opened the names in a Gift Aid claim',
  'claim.decided': 'Checked a Gift Aid claim',
  'claim.marked': 'Wrote down how a Gift Aid claim stands with HMRC',
  'statement.entered': 'Entered a bank statement',
  'statement.moved': 'Moved a bank statement on or back',
  'statement.decided': 'Checked a bank statement',
  'room.given_up': 'Gave up a room they asked for',
  'item.added': 'Added equipment',
  'item.changed': 'Changed equipment',
  'item.lent': 'Lent equipment',
  'item.returned': 'Took equipment back',
  'repair.reported': 'Reported a repair',
  'repair.assigned': 'Said who does a repair',
  'repair.closed': 'Closed a repair',
  'appointment.times_offered': 'Offered appointment times',
  'appointment.time_withdrawn': 'Withdrew an appointment time',
  'appointment.made': 'Made an appointment for someone',
  'appointment.cancelled': 'Cancelled an appointment for someone',
  'class.created': 'Started a class',
  'class.changed': 'Changed a class',
  'lesson.cancelled': 'Cancelled a lesson',
  'teacher.assigned': 'Gave a class to a teacher',
  'teacher.ended': 'Took a class from a teacher',
  'child.added': 'Added a child to a class',
  'child.changed': 'Changed the details of a child',
  'child.placed': 'Moved a child or ended a place',
  'guardian.linked': 'Linked a guardian after checking papers',
  'guardian.renewed': 'Checked a guardian again',
  'guardian.ended': 'Ended the link of a guardian',
  'register.saved': 'Marked a register',
  'note.written': 'Wrote a note about a child',
  'note.withdrawn': 'Took back a note about a child',
  'help.hours_changed': 'Changed the hours for private help',
  'help.recorded': 'Wrote down a request for private help',
  'help.withdrawn': 'Took back a request for private help',
  'case.given': 'Gave a private case to a volunteer',
  'case.returned': 'Gave a private case back',
  'case.entry_added': 'Wrote in a private case',
  'case.decided': 'Finished a private case',
  'review.asked': 'Asked for a private review for someone',
  'review.taken': 'Took a private review',
  'review.released': 'Gave a private review back',
  'review.decided': 'Finished a private review',
  'module.enabled': 'Switched a service on',
  'module.disabled': 'Switched a service off',
};

/** Only facts that help a reader. Internal numbers stay in the record itself. */
function detail({ detail: d }: Shape<'AuditEntry'>): string {
  const parts = [];
  if (typeof d.date === 'string') parts.push(shortDate(d.date));
  if (typeof d.from === 'string' && typeof d.until === 'string')
    parts.push(
      d.from === d.until ? shortDate(d.from) : `${shortDate(d.from)} to ${shortDate(d.until)}`,
    );
  if (typeof d.revision === 'number') parts.push(`revision ${d.revision}`);
  if (typeof d.role === 'string' && d.role in ROLES) parts.push(ROLE_TEXT[d.role as Role][0]);
  if (typeof d.language === 'string') parts.push(d.language);
  if (Array.isArray(d.fields)) parts.push(d.fields.map(String).join(', '));
  return parts.join(' · ');
}

export default function Record() {
  const site = useSite();
  const entries = useInfiniteQuery({
    queryKey: ['record', site.mosqueId],
    queryFn: ({ pageParam }) =>
      ask(
        api.GET('/v1/mosques/{mosqueId}/audit', {
          params: {
            path: { mosqueId: site.mosqueId },
            query: { limit: 50, ...(pageParam ? { cursor: pageParam } : {}) },
          },
        }),
      ),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor,
  });
  return (
    <>
      <PageHead title="Record">
        What changed here and who did it. Nobody can edit this list.
      </PageHead>
      <Loaded query={entries}>
        {({ pages }) => {
          const items = pages.flatMap((p) => p.items);
          if (!items.length) return <Empty>Nothing has happened yet.</Empty>;
          return (
            <>
              <ol className="border-t border-line">
                {items.map((e) => (
                  <li
                    key={e.id}
                    className="grid gap-x-6 border-b border-line py-3 sm:grid-cols-[13rem_minmax(0,1fr)]"
                  >
                    <time dateTime={e.at} className="text-quiet">
                      {momentText(e.at)}
                    </time>
                    <span>
                      <strong>{e.actor ?? 'The system'}</strong>
                      {': '}
                      {e.action in ACTIONS ? ACTIONS[e.action as AuditAction] : e.action}
                      <span className="block text-[0.93em] text-quiet">{detail(e)}</span>
                    </span>
                  </li>
                ))}
              </ol>
              <More query={entries} />
            </>
          );
        }}
      </Loaded>
    </>
  );
}
