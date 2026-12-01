import { db } from '../../../db/connection.js';

export default {
  name: 'attendance',
  title: 'Attendance',
  ownerOnly: false,
  usesRange: true,
  columns: [
    { key: 'checkedInAt', label: 'Checked in', type: 'datetime' },
    { key: 'memberName', label: 'Member', type: 'text' },
    { key: 'memberStatusAtCheckin', label: 'Status at check-in', type: 'text' },
  ],
  extra: (q) => ({ memberId: q.memberId }),
  async run({ from, to, memberId }) {
    let query = db('attendance')
      .leftJoin('members', 'members.id', 'attendance.member_id')
      .whereBetween('attendance.checked_in_at', [`${from} 00:00:00`, `${to} 23:59:59`])
      .select(
        'attendance.checked_in_at as checkedInAt',
        'members.name as memberName',
        'attendance.member_status_at_checkin as memberStatusAtCheckin',
      )
      .orderBy('attendance.checked_in_at', 'desc');
    if (memberId) query = query.where('attendance.member_id', memberId);
    const rows = await query;
    return { rows, totals: null };
  },
};
