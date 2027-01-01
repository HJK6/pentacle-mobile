import 'react-native';

// React Native asks this on every scroll event (ResponderEventPlugin). Its own types leave it out.
declare module 'react-native' {
  interface GestureResponderHandlers {
    onScrollShouldSetResponderCapture?: () => boolean;
  }
}
