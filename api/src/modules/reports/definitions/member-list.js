import { AppError } from '../../../shared/errors.js';
import { listMembers, STATUSES } from '../../members/members.service.js';

const PAGE = 500;

export default {
  name: 'member-list',
  title: 'Member list',
  ownerOnly: false,
  usesRange: false,
  columns: [
    { key: 'code', label: 'Code', type: 'text' },
    { key: 'name', label: 'Name', type: 'text' },
    { key: 'phone', label: 'Phone', type: 'text' },
    { key: 'status', label: 'Status', type: 'text' },
    { key: 'package', label: 'Package', type: 'text' },
    { key: 'trainer', label: 'Trainer', type: 'text' },
    { key: 'joined', label: 'Joined', type: 'date' },
    { key: 'expiry', label: 'Expiry', type: 'date' },
  ],
  extra: (q) => {
    if (q.status && ![...STATUSES, 'blocked'].includes(q.status)) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Unknown member status');
    }
    return { status: q.status, trainerId: q.trainerId };
  },
  async run({ status, trainerId }) {
    const members = [];
    for (let offset = 0; ; offset += PAGE) {
      const page = await listMembers({ status, trainerId, limit: PAGE, offset });
      members.push(...page);
      if (page.length < PAGE) break;
    }
    const rows = members.map((m) => ({
      code: m.memberCode,
      name: m.name,
      phone: m.phone,
      status: m.status,
      package: m.membership?.packageName ?? '',
      trainer: m.membership?.trainerName ?? '',
      joined: m.joinDate,
      expiry: m.membership?.expiryDate ?? null,
    }));
    return { rows, totals: null };
  },
};
