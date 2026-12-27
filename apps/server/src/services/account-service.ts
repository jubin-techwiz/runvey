import { WorkspaceRole } from '@runvey/contracts';
import type { Db } from '../db/client.ts';
import { gone } from '../errors.ts';
import { InstanceMetaRepository } from '../repositories/instance-meta-repository.ts';
import { InvitationRepository, type InvitationRow } from '../repositories/invitation-repository.ts';
import { type NewUser, UserRepository, type UserRow } from '../repositories/user-repository.ts';
import { WorkspaceDirectory } from '../repositories/workspace-directory.ts';

const PERSONAL_WORKSPACE_NAME = 'Personal';

// Creates accounts. Each account comes with its own personal workspace, in the same transaction.
export class AccountService {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  // The owner, during first-run setup. The instance_meta row is the lock: of two setups racing, only
  // one inserts it, so the other gets undefined.
  async createFirstOwner(values: Omit<NewUser, 'instanceRole'>): Promise<UserRow | undefined> {
    return this.db.transaction(async (tx) => {
      const claimed = await new InstanceMetaRepository(tx).claim(
        'setup.completed_at',
        new Date().toISOString(),
      );
      if (!claimed) return undefined;
      return createIn(tx, { ...values, instanceRole: 'owner' });
    });
  }

  // A new member account from an invitation, joining the invitation's workspace if it names one.
  // Throws 410 when someone else used the invitation first.
  async acceptInvitation(
    invitation: InvitationRow,
    values: Omit<NewUser, 'instanceRole'>,
  ): Promise<UserRow> {
    return this.db.transaction(async (tx) => {
      if (!(await new InvitationRepository(tx).markAccepted(invitation.id, new Date()))) {
        throw gone('This invitation has already been used.');
      }
      const user = await createIn(tx, { ...values, instanceRole: 'member' });
      if (invitation.workspaceId) {
        await new WorkspaceDirectory(tx).addMember({
          workspaceId: invitation.workspaceId,
          userId: user.id,
          role: WorkspaceRole.parse(invitation.role),
          addedBy: invitation.invitedBy,
        });
      }
      return user;
    });
  }
}

async function createIn(tx: Db, values: NewUser): Promise<UserRow> {
  const user = await new UserRepository(tx).insert(values);
  await new WorkspaceDirectory(tx).createWorkspace({
    name: PERSONAL_WORKSPACE_NAME,
    kind: 'personal',
    ownerUserId: user.id,
  });
  return user;
}
