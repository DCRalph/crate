// Skia draws what a web view does on a phone (the visualisers, Mix's waveforms), as a TV has none. The phone app is built without it.
module.exports = {
  dependencies: process.env.EXPO_TV === "1" ? {} : { "@shopify/react-native-skia": { platforms: { ios: null, android: null } } },
};
