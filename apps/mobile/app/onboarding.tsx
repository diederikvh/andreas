import { router } from 'expo-router';

import { Onboarding } from '@/components/start/Onboarding';
import { useModeStore } from '@/store/mode';

/** De onboarding opnieuw, vanuit Meer. Zelfde stappen als bij de eerste
    start; wat je al volgt wordt niet nog eens voorgesteld. */
export default function OnboardingAgain() {
  return (
    <Onboarding
      onDone={() => {
        useModeStore.getState().completeOnboarding();
        router.replace('/avond');
      }}
    />
  );
}
