import React from 'react';
import { Redirect } from 'expo-router';
import { withTabScreen } from '../../src/components/TabScreen';

function PersonalRedirect() {
  return <Redirect href="/(tabs)/assistant" />;
}

export default withTabScreen(PersonalRedirect);
