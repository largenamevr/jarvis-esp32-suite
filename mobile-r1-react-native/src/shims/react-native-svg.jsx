import React from 'react';

export default function Svg({ children, ...props }) {
  return <svg {...props}>{children}</svg>;
}
export const Circle = (props) => <circle {...props} />;
export const Ellipse = (props) => <ellipse {...props} />;
export const G = ({ children, ...props }) => <g {...props}>{children}</g>;
export const Line = (props) => <line {...props} />;
export const Path = (props) => <path {...props} />;
export const Polygon = (props) => <polygon {...props} />;
export const Rect = (props) => <rect {...props} />;
