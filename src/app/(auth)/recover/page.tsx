import { AuthCard } from '../AuthCard';
import { RequestRecoveryForm } from './RequestRecoveryForm';

export default function RecoverPage() {
  return (
    <AuthCard title="Reset your password">
      <RequestRecoveryForm />
    </AuthCard>
  );
}
