import type { Grade, Group } from '../../types';
import { api, responseData } from '../../utils/api';

export async function fetchGroups(): Promise<Group[]> {
  return responseData(api.groups.index.$get());
}

export async function fetchJoinedGroups(): Promise<Group[]> {
  return responseData(api.groups.joined.$get());
}

export async function createGroup(data: Partial<Group>): Promise<Group> {
  if (data.name === undefined) throw new Error('Group name is required');
  return responseData(api.groups.index.$post({ json: { name: data.name } }));
}

export async function deleteGroup(id: number): Promise<number> {
  return responseData(
    api.groups[':groupId'].$delete({ param: { groupId: String(id) } }),
  );
}

export async function fetchGroupGrades(
  groupId: number,
  year: number,
  month: number,
): Promise<Grade[]> {
  return responseData(
    api.groups[':groupId'].grades[':year'][':month'].$get({
      param: {
        groupId: String(groupId),
        year: String(year),
        month: String(month),
      },
    }),
  );
}
