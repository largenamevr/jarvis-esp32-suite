import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Ellipse, G, Line, Path, Polygon, Rect } from 'react-native-svg';
import { COLORS } from '../theme';

export default function RabbitBuddy({
  buddy = 'rabbit',
  mood = 'idle',
  accentColor = COLORS.orange,
  onPet,
}) {
  const floatAnim = useRef(new Animated.Value(0)).current;
  const earAnim = useRef(new Animated.Value(0)).current;
  const [blinking, setBlinking] = useState(false);

  useEffect(() => {
    const duration = mood === 'happy' ? 320 : mood === 'speaking' ? 240 : 1400;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(floatAnim, {
          toValue: 1,
          duration,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(floatAnim, {
          toValue: 0,
          duration,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [mood, floatAnim]);

  useEffect(() => {
    const earLoop = Animated.loop(
      Animated.sequence([
        Animated.delay(2400),
        Animated.timing(earAnim, { toValue: 1, duration: 120, useNativeDriver: true }),
        Animated.timing(earAnim, { toValue: 0, duration: 150, useNativeDriver: true }),
      ])
    );
    earLoop.start();
    return () => earLoop.stop();
  }, [earAnim]);

  useEffect(() => {
    const id = setInterval(() => {
      if (mood === 'sleep') return;
      setBlinking(true);
      setTimeout(() => setBlinking(false), 130);
    }, 3400);
    return () => clearInterval(id);
  }, [mood]);

  const translateY = floatAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, mood === 'happy' ? -12 : mood === 'speaking' ? -6 : -5],
  });

  const rotate = earAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', mood === 'happy' ? '4deg' : '2deg'],
  });

  const isHappy = mood === 'happy';
  const isListen = mood === 'listening' || mood === 'alert';
  const isSleep = mood === 'sleep' || mood === 'concerned';
  const isAngry = mood === 'angry';
  const isSpeak = mood === 'speaking';

  return (
    <Pressable onPress={onPet} style={styles.wrap}>
      <Animated.View style={{ transform: [{ translateY }, { rotate }] }}>
        {buddy === 'cozmo' ? (
          <Svg width={220} height={152} viewBox="0 0 220 152">
            <Rect x={14} y={14} width={192} height={124} rx={36} fill="#050608" stroke={accentColor} strokeWidth={2.5} />
            {blinking ? (
              <Rect x={44} y={73} width={132} height={7} rx={3.5} fill={COLORS.cyan} />
            ) : isHappy ? (
              <>
                <Path d="M46 84 Q74 44 102 84" stroke={COLORS.cyan} strokeWidth={14} strokeLinecap="round" fill="none" />
                <Path d="M118 84 Q146 44 174 84" stroke={COLORS.cyan} strokeWidth={14} strokeLinecap="round" fill="none" />
              </>
            ) : (
              <>
                <Rect
                  x={44}
                  y={isSleep ? 68 : 44}
                  width={56}
                  height={isSleep ? 26 : isListen ? 66 : 58}
                  rx={20}
                  fill={COLORS.cyan}
                />
                <Rect
                  x={120}
                  y={isSleep ? 68 : 44}
                  width={56}
                  height={isSleep ? 26 : isListen ? 66 : 58}
                  rx={20}
                  fill={COLORS.cyan}
                />
                {isAngry && (
                  <>
                    <Polygon points="40,40 106,58 106,36 40,36" fill="#050608" />
                    <Polygon points="180,40 114,58 114,36 180,36" fill="#050608" />
                  </>
                )}
              </>
            )}
          </Svg>
        ) : (
          /* Pillowy Rounded Rabbit R1 Mascot */
          <Svg width={220} height={180} viewBox="0 0 220 180">
            {/* Soft ambient glow behind mascot */}
            <Ellipse cx={104} cy={136} rx={68} ry={20} fill={accentColor} opacity={0.18} />

            {/* Back rounded origami ear */}
            <G transform={isSleep ? 'rotate(24 114 78)' : isListen ? 'rotate(-12 114 78)' : 'rotate(0 114 78)'}>
              <Path
                d="M110 80 C112 62, 118 46, 127 36 L149 20 C156 15, 162 20, 159 29 L148 56 C144 65, 136 74, 122 82 Z"
                fill="#E5E7EB"
                stroke="#000000"
                strokeWidth={4}
                strokeLinejoin="round"
              />
              <Path
                d="M118 71 C120 58, 125 46, 132 39 L146 28 C150 25, 152 28, 150 34 L142 53 C139 60, 133 66, 123 72 Z"
                fill={accentColor}
                opacity={0.32}
              />
            </G>

            {/* Pillowy rounded 3D Rabbit R1 Head */}
            <Path
              d="M46 104 C44 88, 56 76, 74 70 L94 64 C104 61, 114 63, 125 69 L142 79 C153 85, 156 95, 156 108 L156 122 C156 135, 148 144, 134 151 L110 161 C100 165, 90 164, 78 158 L56 146 C47 141, 44 132, 45 120 Z"
              fill="#FFFFFF"
              stroke="#000000"
              strokeWidth={4}
              strokeLinejoin="round"
            />
            {/* Soft lower-right shading for plush 3D depth */}
            <Path
              d="M99 124 C114 117, 134 106, 154 96 L154 122 C154 134, 146 142, 133 149 L109 159 C104 161, 100 161, 99 158 Z"
              fill="#E2E8F0"
              opacity={0.75}
            />

            {/* Front rounded origami ear */}
            <G transform={isSleep ? 'rotate(28 134 94)' : isListen ? 'rotate(-10 134 94)' : 'rotate(0 134 94)'}>
              <Path
                d="M132 95 C135 76, 143 58, 153 47 L178 30 C186 24, 192 30, 188 40 L175 71 C170 81, 160 90, 144 98 Z"
                fill="#FFFFFF"
                stroke="#000000"
                strokeWidth={4}
                strokeLinejoin="round"
              />
              <Path
                d="M142 84 C145 70, 151 57, 158 49 L174 38 C178 35, 181 39, 178 45 L168 67 C165 74, 157 81, 146 86 Z"
                fill={accentColor}
                opacity={0.42}
              />
            </G>

            {/* Minimal front-left face: dot eyes + iconic 'x' nose/mouth */}
            {blinking || isSleep ? (
              <>
                <Line x1={55} y1={116} x2={64} y2={120} stroke="#000000" strokeWidth={3.5} strokeLinecap="round" />
                <Line x1={80} y1={129} x2={89} y2={133} stroke="#000000" strokeWidth={3.5} strokeLinecap="round" />
              </>
            ) : isHappy ? (
              <>
                <Path d="M55 119 Q60 111 65 121" stroke="#000000" strokeWidth={3.2} strokeLinecap="round" fill="none" />
                <Path d="M80 132 Q85 124 90 134" stroke="#000000" strokeWidth={3.2} strokeLinecap="round" fill="none" />
              </>
            ) : (
              <>
                <Circle cx={59} cy={117} r={isListen ? 4.8 : 3.8} fill="#000000" />
                <Circle cx={85} cy={130} r={isListen ? 4.8 : 3.8} fill="#000000" />
                {isAngry && (
                  <>
                    <Line x1={54} y1={109} x2={65} y2={114} stroke={COLORS.red} strokeWidth={3} strokeLinecap="round" />
                    <Line x1={91} y1={126} x2={80} y2={124} stroke={COLORS.red} strokeWidth={3} strokeLinecap="round" />
                  </>
                )}
              </>
            )}

            {/* Iconic tiny 'x' nose/mouth (animates to orange 'o' when speaking!) */}
            {isSpeak ? (
              <Circle cx={72} cy={126} r={4.5} fill={accentColor} stroke="#000000" strokeWidth={2} />
            ) : (
              <>
                <Line x1={68} y1={122} x2={75} y2={130} stroke="#000000" strokeWidth={2.8} strokeLinecap="round" />
                <Line x1={75} y1={123} x2={68} y2={129} stroke="#000000" strokeWidth={2.8} strokeLinecap="round" />
              </>
            )}
          </Svg>
        )}
      </Animated.View>
      <View style={styles.hintPill}>
        <Text style={styles.hint}>TAP TO PET • {mood.toUpperCase()}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
  },
  hintPill: {
    backgroundColor: '#17171E',
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 5,
    marginTop: 6,
    borderWidth: 1,
    borderColor: '#24242E',
  },
  hint: {
    color: COLORS.muted,
    fontSize: 10,
    letterSpacing: 1.3,
    fontWeight: '800',
  },
});
