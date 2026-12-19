export interface ChoreReward {
  id: string;
  title: string;
  description: string;
  cost: number;
  active: boolean;
  version: number;
}

export interface RewardRequest {
  id: string;
  profileId: string;
  /** Null after the reward itself is deleted; the snapshot below stays. */
  rewardId: string | null;
  title: string;
  description: string;
  cost: number;
  status: 'pending' | 'approved' | 'declined' | 'cancelled';
  requestedAt: string;
  reviewedAt: string | null;
  version: number;
}

export interface RewardMember {
  profileId: string;
  name: string;
  earned: number;
  spent: number;
  reserved: number;
  available: number;
  goal: Pick<ChoreReward, 'id' | 'title' | 'cost' | 'active'> | null;
  requests: RewardRequest[];
}

export interface RewardsData {
  enabled: boolean;
  canManage: boolean;
  rewards: ChoreReward[];
  members: RewardMember[];
}
