import { useEffect, useState } from 'react';

interface BatteryLike {
  level: number;
  charging: boolean;
  addEventListener(event: string, listener: () => void): void;
  removeEventListener(event: string, listener: () => void): void;
}

interface LowPowerNavigator extends Navigator {
  connection?: { saveData?: boolean };
  getBattery?: () => Promise<BatteryLike>;
}

/**
 * Save-data and battery detection for decorative animation.
 *
 * The dashboard sky and the Kiosk Studio weather page share one rule: a device
 * that asked to save data, or a tablet running on a low battery, should not
 * spend its power on falling rain. Reads are device-local and change nothing.
 */
export function useLowPower(): boolean {
  const [lowPower, setLowPower] = useState(false);

  useEffect(() => {
    const device = navigator as LowPowerNavigator;
    let current = true;
    let cleanup = () => {};
    setLowPower(Boolean(device.connection?.saveData));
    if (device.getBattery) {
      void device
        .getBattery()
        .then((battery) => {
          if (!current) return;
          const update = () => {
            if (current) {
              setLowPower(Boolean(device.connection?.saveData) || (!battery.charging && battery.level <= 0.2));
            }
          };
          update();
          battery.addEventListener('levelchange', update);
          battery.addEventListener('chargingchange', update);
          cleanup = () => {
            battery.removeEventListener('levelchange', update);
            battery.removeEventListener('chargingchange', update);
          };
        })
        .catch(() => {});
    }
    return () => {
      current = false;
      cleanup();
    };
  }, []);

  return lowPower;
}
