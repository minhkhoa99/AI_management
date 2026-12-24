import { Suspense } from 'react';
import { AutomationsScreen } from '../../features/automations/components/automations-screen';

export default function AutomationsPage() {
  // useSearchParams needs a Suspense boundary in a static export.
  return (
    <Suspense fallback={null}>
      <AutomationsScreen />
    </Suspense>
  );
}
