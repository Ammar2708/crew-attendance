import { Redirect } from 'expo-router';

import { OwnerWagesScreen } from '@/components/owner-wages-screen';
import { ScreenLoading } from '@/components/screen-loading';
import { useAuth } from '@/hooks/use-auth';
import { useEmployeeProfile } from '@/hooks/use-employee-profile';

function AuthorizedWages({ userId }: { userId: string }) {
  const { profile, isLoading } = useEmployeeProfile(userId);
  if (isLoading) return <ScreenLoading />;
  if (!profile?.is_active || profile.role !== 'owner') return <Redirect href="/" />;
  return <OwnerWagesScreen />;
}

export default function WagesRoute() {
  const { session, isLoading } = useAuth();
  if (isLoading) return <ScreenLoading />;
  if (!session) return <Redirect href="/" />;
  return <AuthorizedWages key={session.user.id} userId={session.user.id} />;
}
