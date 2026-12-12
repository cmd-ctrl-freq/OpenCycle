# References

These projects and notes informed OpenCycle's protocol work. Code was written independently from the specs and these
descriptions.

- Bluetooth SIG: Fitness Machine Service 1.0, Cycling Power Service 1.1
- dvmarinoff/Auuki: `src/ble/{ftms,cps,wcps}` (AGPL; read for behaviour only). Its issue #306 reports H3 ERG not taking effect.
- GoldenCheetah: `src/Train/BT40Device.cpp`, for the order in which control protocols are chosen
- cagnulein/qdomyos-zwift: `src/devices/bluetooth.cpp` and `wahookickrsnapbike.cpp`. Its Saris option sends HAMMER units to the Wahoo driver (issue #4183).
- kinetic-fit/sensors-swift-trainers: `CycleOpsSerializer.swift`, the CycleOps control point layout
- bocacorazon/trainslowracefast: a Hammer H1 GATT dump, plus a live test showing only `a026e005` controls the brake
- aevans-eng/qdd-gearbox: H2 capture notes, ~1.1 Hz CPS notifications
- DC Rainmaker Saris H3 review (2019): FTMS + CPS, single BLE connection, ANT+ FE-C
- h4l/zwift-workout-file-reference: the .zwo format
