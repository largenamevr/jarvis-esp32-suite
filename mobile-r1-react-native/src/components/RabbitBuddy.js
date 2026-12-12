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
          <Svg width={220} height={150} viewBox="0 0 220 150">
            <Rect x={14} y={14} width={192} height={122} rx={24} fill="#050810" stroke={accentColor} strokeWidth={2.5} />
            {blinking ? (
              <Rect x={42} y={72} width={136} height={6} rx={3} fill={COLORS.cyan} />
            ) : isHappy ? (
              <>
                <Path d="M44 82 Q74 44 104 82" stroke={COLORS.cyan} strokeWidth={14} strokeLinecap="round" fill="none" />
                <Path d="M116 82 Q146 44 176 82" stroke={COLORS.cyan} strokeWidth={14} strokeLinecap="round" fill="none" />
              </>
            ) : (
              <>
                <Rect
                  x={44}
                  y={isSleep ? 68 : 44}
                  width={56}
                  height={isSleep ? 26 : isListen ? 66 : 58}
                  rx={16}
                  fill={COLORS.cyan}
                />
                <Rect
                  x={120}
                  y={isSleep ? 68 : 44}
                  width={56}
                  height={isSleep ? 26 : isListen ? 66 : 58}
                  rx={16}
                  fill={COLORS.cyan}
                />
                {isAngry && (
                  <>
                    <Polygon points="40,40 106,58 106,36 40,36" fill="#050810" />
                    <Polygon points="180,40 114,58 114,36 180,36" fill="#050810" />
                  </>
                )}
              </>
            )}
          </Svg>
        ) : (
          /* Full-color 3D-shaded Rabbit R1 Origami Cube Mascot */
          <Svg width={220} height={180} viewBox="0 0 220 180">
            {/* Soft ambient glow behind mascot */}
            <Ellipse cx={104} cy={126} rx={68} ry={22} fill={accentColor} opacity={0.18} />

            {/* Back angled origami diamond ear */}
            <G transform={isSleep ? 'rotate(24 114 78)' : isListen ? 'rotate(-14 114 78)' : 'rotate(0 114 78)'}>
              <Polygon
                points="108,82 118,44 156,18 144,58"
                fill="#E2E8F0"
                stroke="#0B0C10"
                strokeWidth={4}
                strokeLinejoin="round"
              />
              <Polygon points="116,72 124,48 148,30 140,54" fill={accentColor} opacity={0.28} />
            </G>

            {/* 3D Isometric Rounded Origami Cube Head (3-facet color shading!) */}
            {/* Top bright facet */}
            <Polygon
              points="46,96 98,66 150,94 98,122"
              fill="#FFFFFF"
              stroke="#0B0C10"
              strokeWidth={3}
              strokeLinejoin="round"
            />
            {/* Front-left face facet */}
            <Polygon
              points="46,96 98,122 98,158 46,132"
              fill="#E2E8F0"
              stroke="#0B0C10"
              strokeWidth={3}
              strokeLinejoin="round"
            />
            {/* Right side facet */}
            <Polygon
              points="98,122 150,94 150,130 98,158"
              fill="#CBD5E1"
              stroke="#0B0C10"
              strokeWidth={3}
              strokeLinejoin="round"
            />

            {/* Front angled origami diamond ear (overlaps head cleanly with dark outline) */}
            <G transform={isSleep ? 'rotate(28 134 94)' : isListen ? 'rotate(-12 134 94)' : 'rotate(0 134 94)'}>
              <Polygon
                points="132,96 146,56 188,30 172,74"
                fill="#FFFFFF"
                stroke="#0B0C10"
                strokeWidth={4}
                strokeLinejoin="round"
              />
              <Polygon points="142,84 152,60 178,42 168,68" fill={accentColor} opacity={0.42} />
            </G>

            {/* Minimal front-left isometric face: dot eyes + iconic 'x' nose/mouth */}
            {blinking || isSleep ? (
              <>
                <Line x1={55} y1={116} x2={64} y2={120} stroke="#0B0C10" strokeWidth={3.5} strokeLinecap="round" />
                <Line x1={80} y1={129} x2={89} y2={133} stroke="#0B0C10" strokeWidth={3.5} strokeLinecap="round" />
              </>
            ) : isHappy ? (
              <>
                <Path d="M55 119 L60 113 L65 121" stroke="#0B0C10" strokeWidth={3.2} strokeLinecap="round" fill="none" />
                <Path d="M80 132 L85 126 L90 134" stroke="#0B0C10" strokeWidth={3.2} strokeLinecap="round" fill="none" />
              </>
            ) : (
              <>
                <Circle cx={59} cy={117} r={isListen ? 4.8 : 3.8} fill="#0B0C10" />
                <Circle cx={85} cy={130} r={isListen ? 4.8 : 3.8} fill="#0B0C10" />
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
              <Circle cx={72} cy={126} r={4.5} fill={accentColor} stroke="#0B0C10" strokeWidth={2} />
            ) : (
              <>
                <Line x1={68} y1={122} x2={75} y2={130} stroke="#0B0C10" strokeWidth={2.8} strokeLinecap="round" />
                <Line x1={75} y1={123} x2={68} y2={129} stroke="#0B0C10" strokeWidth={2.8} strokeLinecap="round" />
              </>
            )}
          </Svg>
        )}
      </Animated.View>
      <Text style={styles.hint}>Tap buddy to pet • {mood.toUpperCase()}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
  },
  hint: {
    color: COLORS.muted,
    fontSize: 11,
    letterSpacing: 1.2,
    fontWeight: '700',
    marginTop: 4,
  },
});
