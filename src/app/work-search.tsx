import { Redirect } from 'expo-router';

import { OwnerWorkSearchScreen } from '@/components/owner-work-search-screen';
import { ScreenLoading } from '@/components/screen-loading';
import { useAuth } from '@/hooks/use-auth';
import { useEmployeeProfile } from '@/hooks/use-employee-profile';

function AuthorizedWorkSearch({ userId }: { userId: string }) {
  const { profile, isLoading } = useEmployeeProfile(userId);
  if (isLoading) return <ScreenLoading />;
  if (!profile?.is_active || profile.role !== 'owner') return <Redirect href="/" />;
  return <OwnerWorkSearchScreen />;
}

export default function WorkSearchRoute() {
  const { session, isLoading } = useAuth();
  if (isLoading) return <ScreenLoading />;
  if (!session) return <Redirect href="/" />;
  return <AuthorizedWorkSearch key={session.user.id} userId={session.user.id} />;
}
