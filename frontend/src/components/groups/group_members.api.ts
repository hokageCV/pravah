import type { MemberHabit, Membership, User } from '../../types';
import { api, responseData } from '../../utils/api';

export async function createMembership(
  groupId: number,
  userId: number,
): Promise<Membership> {
  return responseData(
    api.groups[':groupId'].members.$post({
      param: { groupId: String(groupId) },
      json: { userId },
    }),
  );
}

export async function fetchMembersWithHabits(
  groupId: number,
): Promise<MemberHabit[]> {
  return responseData(
    api.groups[':groupId'].members['with-habits'].$get({
      param: { groupId: String(groupId) },
    }),
  );
}

export async function searchUsers(
  groupId: number,
  query: string,
): Promise<Pick<User, 'id' | 'username'>[]> {
  return responseData(
    api.groups[':groupId'].members.search.$get({
      param: { groupId: String(groupId) },
      query: { query },
    }),
  );
}
