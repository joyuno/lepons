import { useEffect, useState } from "react";
import { Animated, Easing, useColorScheme, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";

import { useLive } from "@/motion";

/**
 * Five bots standing together over the empty all-bots chat (the 봇 tab's first screen). They pop up in turn, breathe
 * (rise and sway, the back ones less), and lean with a finger dragged over them, nearer ones more. Core Animated on the
 * native driver throughout, the drag too (an Animated.event the gesture handler drives); still when reduce motion is on.
 */

// [picture, left, bottom, size, depth (1 = front), breath ms, shadow from the bottom %], back to front as drawn.
// `i` is each one's turn to pop up: 리더 first, as in the mock-up.
const CAST = [
  { i: 0, pic: require("../assets/bots/group/g03.png"), x: 92, y: 30, s: 112, d: 0.45, t: 3400, sb: 6 },
  { i: 1, pic: require("../assets/bots/group/g11.png"), x: 170, y: 30, s: 98, d: 0.55, t: 3000, sb: 6 },
  { i: 4, pic: require("../assets/bots/group/g09.png"), x: 190, y: -8, s: 94, d: 0.8, t: 3100, sb: 6 },
  { i: 2, pic: require("../assets/bots/group/g05.png"), x: 14, y: -20, s: 118, d: 1, t: 3800, sb: 21 },
  { i: 3, pic: require("../assets/bots/group/g07.png"), x: 100, y: -8, s: 98, d: 1, t: 2600, sb: 6 },
] as const;

/** How far a drag goes to lean all the way. */
const REACH = { x: 150, y: 120 };

export function BotGroup() {
  const live = useLive();
  // Pops up only when it first shows while it may move; else it stands at rest.
  const [pop] = useState(() => live);
  const [drag] = useState(() => {
    const x = new Animated.Value(0);
    const y = new Animated.Value(0);
    const lean = (v: Animated.Value, reach: number) => v.interpolate({ inputRange: [-reach, reach], outputRange: [-1, 1], extrapolate: "clamp" });
    return {
      x, y, px: lean(x, REACH.x), py: lean(y, REACH.y),
      event: Animated.event([{ nativeEvent: { handlerData: { translationX: x, translationY: y } } }], { useNativeDriver: true }),
    };
  });
  const pan = usePanGesture({
    enabled: live,
    useAnimated: true,
    // A finger back on them before they settled: from where they lean now, not a spring fighting the drag.
    onBegin: () => {
      drag.x.stopAnimation();
      drag.y.stopAnimation();
    },
    onUpdate: drag.event as never,
    onFinalize: () => {
      for (const v of [drag.x, drag.y]) Animated.spring(v, { toValue: 0, damping: 14, stiffness: 120, useNativeDriver: true }).start();
    },
  });
  return (
    <GestureDetector gesture={pan}>
      <View style={{ width: 290, height: 168, marginBottom: 6 }} accessible={false} importantForAccessibility="no-hide-descendants">
        {CAST.map((one) => <Member key={one.i} one={one} pop={pop} live={live} px={drag.px} py={drag.py} />)}
      </View>
    </GestureDetector>
  );
}

function Member({ one, pop, live, px, py }: { one: (typeof CAST)[number]; pop: boolean; live: boolean; px: Animated.AnimatedInterpolation<number>; py: Animated.AnimatedInterpolation<number> }) {
  const dark = useColorScheme() === "dark";
  const [v] = useState(() => {
    const shown = new Animated.Value(pop ? 0 : 1);
    const spring = new Animated.Value(pop ? 0 : 1);
    const breath = new Animated.Value(0);
    return {
      shown, spring, breath,
      tilt: [
        { perspective: 600 },
        { translateX: Animated.multiply(px, one.d * 10) },
        { translateY: Animated.multiply(py, one.d * 6) },
        { rotateY: Animated.multiply(px, one.d * 14).interpolate({ inputRange: [-14, 14], outputRange: ["-14deg", "14deg"] }) },
      ],
      pop: [
        { translateY: spring.interpolate({ inputRange: [0, 1], outputRange: [22, 0] }) },
        { scale: spring.interpolate({ inputRange: [0, 1], outputRange: [0.55, 1] }) },
      ],
      bob: [
        { translateY: breath.interpolate({ inputRange: [0, 1], outputRange: [0, -7 * one.d] }) },
        { rotate: breath.interpolate({ inputRange: [0, 1], outputRange: ["-1.5deg", "1.5deg"] }) },
      ],
      shadow: { opacity: breath.interpolate({ inputRange: [0, 1], outputRange: [1, 0.6] }), transform: [{ scaleX: breath.interpolate({ inputRange: [0, 1], outputRange: [1, 0.82] }) }] },
    };
  });
  useEffect(() => {
    if (!pop) return;
    const delay = one.i * 70 + 120;
    const run = Animated.parallel([
      Animated.spring(v.spring, { toValue: 1, damping: 12, stiffness: 180, delay, useNativeDriver: true }),
      Animated.timing(v.shown, { toValue: 1, duration: 180, delay, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
    ]);
    run.start();
    return () => run.stop();
  }, [pop, v, one.i]);
  // Breathing only while the screen may move (in view, app in front, reduce motion off); each starts at its own beat.
  useEffect(() => {
    if (!live) return;
    const half = (toValue: number) => Animated.timing(v.breath, { toValue, duration: one.t, easing: Easing.inOut(Easing.sin), useNativeDriver: true });
    const loop = Animated.sequence([Animated.delay(one.i * 700), Animated.loop(Animated.sequence([half(1), half(0)]))]);
    loop.start();
    return () => {
      loop.stop();
      v.breath.setValue(0);
    };
  }, [live, v, one.t, one.i]);
  return (
    <Animated.View style={{ position: "absolute", left: one.x, bottom: one.y, width: one.s, height: one.s, transform: v.tilt }}>
      <Animated.View style={[{ position: "absolute", left: "18%", right: "18%", bottom: `${one.sb}%`, height: "9%", borderRadius: one.s, backgroundColor: dark ? "#00000066" : "#1f23281f" }, v.shadow]} />
      <Animated.View style={{ flex: 1, opacity: v.shown, transform: v.pop }}>
        <Animated.Image source={one.pic} style={{ width: one.s, height: one.s, transformOrigin: "50% 90%", transform: v.bob }} accessibilityIgnoresInvertColors />
      </Animated.View>
    </Animated.View>
  );
}
