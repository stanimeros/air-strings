// Synthetic hands for tests: an open or pinching hand of 21 points around a fingertip.

export const FPS = 30;

// The index fingertip sits exactly on `tip`; the rest of the hand hangs below it.
export const openHand = ({ x, y }, size = 120) => {
  const points = Array.from({ length: 21 }, () => ({ x, y: y + size * 1.6 }));
  points[5] = { x: x - size * 0.3, y: y + size };
  points[9] = { x, y: y + size };
  points[17] = { x: x + size * 0.45, y: y + size * 1.1 };
  points[0] = { x, y: y + size * 2 };
  points[4] = { x: x - size * 0.9, y: y + size * 1.2 };
  points[8] = { x, y };
  points[12] = { x: x + size * 0.2, y: y + size * 1.3 };
  points[16] = { x: x + size * 0.3, y: y + size * 1.4 };
  points[20] = { x: x + size * 0.45, y: y + size * 1.5 };
  return points;
};

export const pinchingHand = ({ x, y }, size = 120) => {
  const points = openHand({ x, y }, size);
  for (const tip of [4, 8, 12]) points[tip] = { x, y };
  return points;
};
