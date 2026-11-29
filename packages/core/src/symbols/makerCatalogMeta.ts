import type { MakerSymbolVerificationMeta } from './parser.js';

export interface MakerPinSpec {
  number: string;
  name: string;
  electricalType:
    | 'power_in'
    | 'power_out'
    | 'bidirectional'
    | 'input'
    | 'output'
    | 'passive';
  side: 'left' | 'right';
}

export interface MakerSymbolDefinition {
  name: string;
  referencePrefix: string;
  description: string;
  keywords: string;
  meta: MakerSymbolVerificationMeta;
  pins: MakerPinSpec[];
}

export const MAKER_SYMBOL_DEFINITIONS: readonly MakerSymbolDefinition[] = [
  {
    name: 'ESP32-DevKit-V1-30pin',
    referencePrefix: 'U',
    description: 'DOIT ESP32 DevKit V1 (30-pin) Wi-Fi/BLE development board, 3.3V logic',
    keywords: 'esp32 devkit v1 30pin wifi ble mcu board 3.3v',
    meta: {
      variant: 'DOIT ESP32 DevKit V1 (30-pin)',
      category: 'board',
      logicVoltageV: 3.3,
      supplyVoltageRange: '5V via Micro-USB or VIN (7-12V max via onboard AMS1117-3.3)',
      verifiedDate: '2026-11-27',
      officialDocUrl: 'https://docs.espressif.com/projects/esp-idf/en/stable/esp32/hw-reference/esp32/get-started-devkitc.html',
      physicalIdentification: '15 pins per side (30 total), single Micro-USB port (CP2102), ESP-WROOM-32 metal shield, EN + BOOT buttons.',
      notes: '3.3V logic only (not 5V tolerant). GPIO34/35/36/39 are input-only. Avoid pulling GPIO0/2/12/15 incorrectly at boot.',
    },
    pins: [
      { number: '1', name: 'EN', electricalType: 'input', side: 'left' },
      { number: '2', name: 'GPIO36_VP', electricalType: 'input', side: 'left' },
      { number: '3', name: 'GPIO39_VN', electricalType: 'input', side: 'left' },
      { number: '4', name: 'GPIO34', electricalType: 'input', side: 'left' },
      { number: '5', name: 'GPIO35', electricalType: 'input', side: 'left' },
      { number: '6', name: 'GPIO32', electricalType: 'bidirectional', side: 'left' },
      { number: '7', name: 'GPIO33', electricalType: 'bidirectional', side: 'left' },
      { number: '8', name: 'GPIO25', electricalType: 'bidirectional', side: 'left' },
      { number: '9', name: 'GPIO26', electricalType: 'bidirectional', side: 'left' },
      { number: '10', name: 'GPIO27', electricalType: 'bidirectional', side: 'left' },
      { number: '11', name: 'GPIO14', electricalType: 'bidirectional', side: 'left' },
      { number: '12', name: 'GPIO12', electricalType: 'bidirectional', side: 'left' },
      { number: '13', name: 'GND', electricalType: 'power_in', side: 'left' },
      { number: '14', name: 'GPIO13', electricalType: 'bidirectional', side: 'left' },
      { number: '15', name: 'VIN', electricalType: 'power_in', side: 'left' },
      { number: '16', name: '3V3', electricalType: 'power_out', side: 'right' },
      { number: '17', name: 'GND', electricalType: 'power_in', side: 'right' },
      { number: '18', name: 'GPIO15', electricalType: 'bidirectional', side: 'right' },
      { number: '19', name: 'GPIO2', electricalType: 'bidirectional', side: 'right' },
      { number: '20', name: 'GPIO4', electricalType: 'bidirectional', side: 'right' },
      { number: '21', name: 'GPIO16_RX2', electricalType: 'bidirectional', side: 'right' },
      { number: '22', name: 'GPIO17_TX2', electricalType: 'bidirectional', side: 'right' },
      { number: '23', name: 'GPIO5', electricalType: 'bidirectional', side: 'right' },
      { number: '24', name: 'GPIO18_SCK', electricalType: 'bidirectional', side: 'right' },
      { number: '25', name: 'GPIO19_MISO', electricalType: 'bidirectional', side: 'right' },
      { number: '26', name: 'GPIO21_SDA', electricalType: 'bidirectional', side: 'right' },
      { number: '27', name: 'GPIO3_RX0', electricalType: 'bidirectional', side: 'right' },
      { number: '28', name: 'GPIO1_TX0', electricalType: 'bidirectional', side: 'right' },
      { number: '29', name: 'GPIO22_SCL', electricalType: 'bidirectional', side: 'right' },
      { number: '30', name: 'GPIO23_MOSI', electricalType: 'bidirectional', side: 'right' },
    ],
  },
  {
    name: 'ESP32-S3-DevKitC-1-v1.1',
    referencePrefix: 'U',
    description: 'Espressif ESP32-S3-DevKitC-1 v1.1 (44-pin J1/J3 headers), 3.3V logic',
    keywords: 'esp32-s3 esp32s3 devkitc-1 v1.1 44pin wifi ble usb otg mcu board',
    meta: {
      variant: 'Espressif ESP32-S3-DevKitC-1 v1.1 (44-pin)',
      category: 'board',
      logicVoltageV: 3.3,
      supplyVoltageRange: '5V via USB-to-UART, ESP32-S3 USB, or 5V pin (use one source at a time)',
      verifiedDate: '2026-11-27',
      officialDocUrl: 'https://docs.espressif.com/projects/esp-dev-kits/en/latest/esp32s3/esp32-s3-devkitc-1/user_guide_v1.1.html',
      physicalIdentification:
        '22 pins per side (J1 left, J3 right = 44 total), silkscreen "ESP32-S3-DevKitC-1". Per Espressif v1.1 guide, USB-to-UART port is Micro-USB (CP2102N) alongside the native ESP32-S3 USB port (Micro-USB on v1.1 spec; some later batches ship USB-C with identical J1/J3 pinouts). Onboard RGB LED is on GPIO38.',
      notes: '3.3V logic only (not 5V tolerant). Strapping pins: GPIO0, GPIO3, GPIO45, GPIO46. GPIO35-37 reserved on Octal PSRAM/Flash variants.',
    },
    pins: [
      // Left header J1 (pins 1..22) per Espressif v1.1 Header Block
      { number: 'J1-1', name: '3V3', electricalType: 'power_out', side: 'left' },
      { number: 'J1-2', name: '3V3', electricalType: 'power_out', side: 'left' },
      { number: 'J1-3', name: 'RST', electricalType: 'input', side: 'left' },
      { number: 'J1-4', name: 'GPIO4', electricalType: 'bidirectional', side: 'left' },
      { number: 'J1-5', name: 'GPIO5', electricalType: 'bidirectional', side: 'left' },
      { number: 'J1-6', name: 'GPIO6', electricalType: 'bidirectional', side: 'left' },
      { number: 'J1-7', name: 'GPIO7', electricalType: 'bidirectional', side: 'left' },
      { number: 'J1-8', name: 'GPIO15', electricalType: 'bidirectional', side: 'left' },
      { number: 'J1-9', name: 'GPIO16', electricalType: 'bidirectional', side: 'left' },
      { number: 'J1-10', name: 'GPIO17', electricalType: 'bidirectional', side: 'left' },
      { number: 'J1-11', name: 'GPIO18', electricalType: 'bidirectional', side: 'left' },
      { number: 'J1-12', name: 'GPIO8', electricalType: 'bidirectional', side: 'left' },
      { number: 'J1-13', name: 'GPIO3', electricalType: 'bidirectional', side: 'left' },
      { number: 'J1-14', name: 'GPIO46', electricalType: 'bidirectional', side: 'left' },
      { number: 'J1-15', name: 'GPIO9', electricalType: 'bidirectional', side: 'left' },
      { number: 'J1-16', name: 'GPIO10', electricalType: 'bidirectional', side: 'left' },
      { number: 'J1-17', name: 'GPIO11', electricalType: 'bidirectional', side: 'left' },
      { number: 'J1-18', name: 'GPIO12', electricalType: 'bidirectional', side: 'left' },
      { number: 'J1-19', name: 'GPIO13', electricalType: 'bidirectional', side: 'left' },
      { number: 'J1-20', name: 'GPIO14', electricalType: 'bidirectional', side: 'left' },
      { number: 'J1-21', name: '5V', electricalType: 'power_in', side: 'left' },
      { number: 'J1-22', name: 'GND', electricalType: 'power_in', side: 'left' },
      // Right header J3 (pins 1..22) per Espressif v1.1 Header Block
      { number: 'J3-1', name: 'GND', electricalType: 'power_in', side: 'right' },
      { number: 'J3-2', name: 'TX_GPIO43', electricalType: 'bidirectional', side: 'right' },
      { number: 'J3-3', name: 'RX_GPIO44', electricalType: 'bidirectional', side: 'right' },
      { number: 'J3-4', name: 'GPIO1', electricalType: 'bidirectional', side: 'right' },
      { number: 'J3-5', name: 'GPIO2', electricalType: 'bidirectional', side: 'right' },
      { number: 'J3-6', name: 'GPIO42', electricalType: 'bidirectional', side: 'right' },
      { number: 'J3-7', name: 'GPIO41', electricalType: 'bidirectional', side: 'right' },
      { number: 'J3-8', name: 'GPIO40', electricalType: 'bidirectional', side: 'right' },
      { number: 'J3-9', name: 'GPIO39', electricalType: 'bidirectional', side: 'right' },
      { number: 'J3-10', name: 'GPIO38_RGB', electricalType: 'bidirectional', side: 'right' },
      { number: 'J3-11', name: 'GPIO37', electricalType: 'bidirectional', side: 'right' },
      { number: 'J3-12', name: 'GPIO36', electricalType: 'bidirectional', side: 'right' },
      { number: 'J3-13', name: 'GPIO35', electricalType: 'bidirectional', side: 'right' },
      { number: 'J3-14', name: 'GPIO0_BOOT', electricalType: 'bidirectional', side: 'right' },
      { number: 'J3-15', name: 'GPIO45', electricalType: 'bidirectional', side: 'right' },
      { number: 'J3-16', name: 'GPIO48', electricalType: 'bidirectional', side: 'right' },
      { number: 'J3-17', name: 'GPIO47', electricalType: 'bidirectional', side: 'right' },
      { number: 'J3-18', name: 'GPIO21', electricalType: 'bidirectional', side: 'right' },
      { number: 'J3-19', name: 'GPIO20_DP', electricalType: 'bidirectional', side: 'right' },
      { number: 'J3-20', name: 'GPIO19_DN', electricalType: 'bidirectional', side: 'right' },
      { number: 'J3-21', name: 'GND', electricalType: 'power_in', side: 'right' },
      { number: 'J3-22', name: 'GND', electricalType: 'power_in', side: 'right' },
    ],
  },
  {
    name: 'Arduino-Uno-R3',
    referencePrefix: 'U',
    description: 'Arduino Uno R3 (ATmega328P) development board, 5V logic',
    keywords: 'arduino uno r3 atmega328p avr 5v board mcu',
    meta: {
      variant: 'Arduino Uno Rev3 (ATmega328P)',
      category: 'board',
      logicVoltageV: 5,
      supplyVoltageRange: '5V via USB-B or 7-12V via DC barrel jack / VIN',
      verifiedDate: '2026-11-27',
      officialDocUrl: 'https://docs.arduino.cc/hardware/uno-rev3/',
      physicalIdentification: 'Full-size Uno form factor, USB Type-B port, DC barrel jack, DIP-28 ATmega328P, silkscreen "UNO".',
      notes: '5V logic. 20mA recommended max per GPIO pin (40mA abs max); 3V3 pin limited to 50mA.',
    },
    pins: [
      { number: 'IOREF', name: 'IOREF', electricalType: 'power_out', side: 'left' },
      { number: 'RESET', name: 'RESET', electricalType: 'input', side: 'left' },
      { number: '3V3', name: '3V3', electricalType: 'power_out', side: 'left' },
      { number: '5V', name: '5V', electricalType: 'power_out', side: 'left' },
      { number: 'GND1', name: 'GND', electricalType: 'power_in', side: 'left' },
      { number: 'GND2', name: 'GND', electricalType: 'power_in', side: 'left' },
      { number: 'VIN', name: 'VIN', electricalType: 'power_in', side: 'left' },
      { number: 'A0', name: 'A0', electricalType: 'bidirectional', side: 'left' },
      { number: 'A1', name: 'A1', electricalType: 'bidirectional', side: 'left' },
      { number: 'A2', name: 'A2', electricalType: 'bidirectional', side: 'left' },
      { number: 'A3', name: 'A3', electricalType: 'bidirectional', side: 'left' },
      { number: 'A4', name: 'A4_SDA', electricalType: 'bidirectional', side: 'left' },
      { number: 'A5', name: 'A5_SCL', electricalType: 'bidirectional', side: 'left' },
      { number: 'AREF', name: 'AREF', electricalType: 'input', side: 'left' },
      { number: 'D0', name: 'D0_RX', electricalType: 'bidirectional', side: 'right' },
      { number: 'D1', name: 'D1_TX', electricalType: 'bidirectional', side: 'right' },
      { number: 'D2', name: 'D2', electricalType: 'bidirectional', side: 'right' },
      { number: 'D3', name: 'D3_PWM', electricalType: 'bidirectional', side: 'right' },
      { number: 'D4', name: 'D4', electricalType: 'bidirectional', side: 'right' },
      { number: 'D5', name: 'D5_PWM', electricalType: 'bidirectional', side: 'right' },
      { number: 'D6', name: 'D6_PWM', electricalType: 'bidirectional', side: 'right' },
      { number: 'D7', name: 'D7', electricalType: 'bidirectional', side: 'right' },
      { number: 'D8', name: 'D8', electricalType: 'bidirectional', side: 'right' },
      { number: 'D9', name: 'D9_PWM', electricalType: 'bidirectional', side: 'right' },
      { number: 'D10', name: 'D10_SS', electricalType: 'bidirectional', side: 'right' },
      { number: 'D11', name: 'D11_MOSI', electricalType: 'bidirectional', side: 'right' },
      { number: 'D12', name: 'D12_MISO', electricalType: 'bidirectional', side: 'right' },
      { number: 'D13', name: 'D13_SCK', electricalType: 'bidirectional', side: 'right' },
      { number: 'GND3', name: 'GND', electricalType: 'power_in', side: 'right' },
      { number: 'SDA', name: 'SDA', electricalType: 'bidirectional', side: 'right' },
      { number: 'SCL', name: 'SCL', electricalType: 'bidirectional', side: 'right' },
    ],
  },
  {
    name: 'Arduino-Nano-V3',
    referencePrefix: 'U',
    description: 'Arduino Nano V3 (ATmega328P) breadboard-friendly 30-pin board, 5V logic',
    keywords: 'arduino nano v3 atmega328p 30pin 5v board mcu',
    meta: {
      variant: 'Arduino Nano V3 (30-pin, ATmega328P)',
      category: 'board',
      logicVoltageV: 5,
      supplyVoltageRange: '5V via Mini-USB or 7-12V via VIN',
      verifiedDate: '2026-11-27',
      officialDocUrl: 'https://docs.arduino.cc/hardware/nano/',
      physicalIdentification: '15 pins per side (30 total), Mini-USB connector, 6-pin ICSP header at opposite end.',
      notes: '5V logic. A6 and A7 are analog input-only.',
    },
    pins: [
      { number: '1', name: 'D1_TX', electricalType: 'bidirectional', side: 'left' },
      { number: '2', name: 'D0_RX', electricalType: 'bidirectional', side: 'left' },
      { number: '3', name: 'RESET', electricalType: 'input', side: 'left' },
      { number: '4', name: 'GND', electricalType: 'power_in', side: 'left' },
      { number: '5', name: 'D2', electricalType: 'bidirectional', side: 'left' },
      { number: '6', name: 'D3_PWM', electricalType: 'bidirectional', side: 'left' },
      { number: '7', name: 'D4', electricalType: 'bidirectional', side: 'left' },
      { number: '8', name: 'D5_PWM', electricalType: 'bidirectional', side: 'left' },
      { number: '9', name: 'D6_PWM', electricalType: 'bidirectional', side: 'left' },
      { number: '10', name: 'D7', electricalType: 'bidirectional', side: 'left' },
      { number: '11', name: 'D8', electricalType: 'bidirectional', side: 'left' },
      { number: '12', name: 'D9_PWM', electricalType: 'bidirectional', side: 'left' },
      { number: '13', name: 'D10_SS', electricalType: 'bidirectional', side: 'left' },
      { number: '14', name: 'D11_MOSI', electricalType: 'bidirectional', side: 'left' },
      { number: '15', name: 'D12_MISO', electricalType: 'bidirectional', side: 'left' },
      { number: '16', name: 'D13_SCK', electricalType: 'bidirectional', side: 'right' },
      { number: '17', name: '3V3', electricalType: 'power_out', side: 'right' },
      { number: '18', name: 'AREF', electricalType: 'input', side: 'right' },
      { number: '19', name: 'A0', electricalType: 'bidirectional', side: 'right' },
      { number: '20', name: 'A1', electricalType: 'bidirectional', side: 'right' },
      { number: '21', name: 'A2', electricalType: 'bidirectional', side: 'right' },
      { number: '22', name: 'A3', electricalType: 'bidirectional', side: 'right' },
      { number: '23', name: 'A4_SDA', electricalType: 'bidirectional', side: 'right' },
      { number: '24', name: 'A5_SCL', electricalType: 'bidirectional', side: 'right' },
      { number: '25', name: 'A6', electricalType: 'input', side: 'right' },
      { number: '26', name: 'A7', electricalType: 'input', side: 'right' },
      { number: '27', name: '5V', electricalType: 'power_out', side: 'right' },
      { number: '28', name: 'RESET', electricalType: 'input', side: 'right' },
      { number: '29', name: 'GND', electricalType: 'power_in', side: 'right' },
      { number: '30', name: 'VIN', electricalType: 'power_in', side: 'right' },
    ],
  },
  {
    name: 'Raspberry-Pi-Pico',
    referencePrefix: 'U',
    description: 'Raspberry Pi Pico (RP2040) 40-pin microcontroller board, 3.3V logic',
    keywords: 'raspberry pi pico rp2040 40pin 3.3v board mcu',
    meta: {
      variant: 'Raspberry Pi Pico (RP2040, 40-pin)',
      category: 'board',
      logicVoltageV: 3.3,
      supplyVoltageRange: '5V via Micro-USB (VBUS) or 1.8-5.5V via VSYS',
      verifiedDate: '2026-11-27',
      officialDocUrl: 'https://datasheets.raspberrypi.com/pico/pico-datasheet.pdf',
      physicalIdentification: '20 pins per side (40 total, castellated), Micro-USB port, BOOTSEL button, RP2040 IC, no metal RF shield.',
      notes: '3.3V logic only (not 5V tolerant). 3V3(OUT) budget up to 300mA.',
    },
    pins: [
      { number: '1', name: 'GP0', electricalType: 'bidirectional', side: 'left' },
      { number: '2', name: 'GP1', electricalType: 'bidirectional', side: 'left' },
      { number: '3', name: 'GND', electricalType: 'power_in', side: 'left' },
      { number: '4', name: 'GP2', electricalType: 'bidirectional', side: 'left' },
      { number: '5', name: 'GP3', electricalType: 'bidirectional', side: 'left' },
      { number: '6', name: 'GP4', electricalType: 'bidirectional', side: 'left' },
      { number: '7', name: 'GP5', electricalType: 'bidirectional', side: 'left' },
      { number: '8', name: 'GND', electricalType: 'power_in', side: 'left' },
      { number: '9', name: 'GP6', electricalType: 'bidirectional', side: 'left' },
      { number: '10', name: 'GP7', electricalType: 'bidirectional', side: 'left' },
      { number: '11', name: 'GP8', electricalType: 'bidirectional', side: 'left' },
      { number: '12', name: 'GP9', electricalType: 'bidirectional', side: 'left' },
      { number: '13', name: 'GND', electricalType: 'power_in', side: 'left' },
      { number: '14', name: 'GP10', electricalType: 'bidirectional', side: 'left' },
      { number: '15', name: 'GP11', electricalType: 'bidirectional', side: 'left' },
      { number: '16', name: 'GP12', electricalType: 'bidirectional', side: 'left' },
      { number: '17', name: 'GP13', electricalType: 'bidirectional', side: 'left' },
      { number: '18', name: 'GND', electricalType: 'power_in', side: 'left' },
      { number: '19', name: 'GP14', electricalType: 'bidirectional', side: 'left' },
      { number: '20', name: 'GP15', electricalType: 'bidirectional', side: 'left' },
      { number: '40', name: 'VBUS', electricalType: 'power_in', side: 'right' },
      { number: '39', name: 'VSYS', electricalType: 'power_in', side: 'right' },
      { number: '38', name: 'GND', electricalType: 'power_in', side: 'right' },
      { number: '37', name: '3V3_EN', electricalType: 'input', side: 'right' },
      { number: '36', name: '3V3_OUT', electricalType: 'power_out', side: 'right' },
      { number: '35', name: 'ADC_VREF', electricalType: 'input', side: 'right' },
      { number: '34', name: 'GP28_ADC2', electricalType: 'bidirectional', side: 'right' },
      { number: '33', name: 'AGND', electricalType: 'power_in', side: 'right' },
      { number: '32', name: 'GP27_ADC1', electricalType: 'bidirectional', side: 'right' },
      { number: '31', name: 'GP26_ADC0', electricalType: 'bidirectional', side: 'right' },
      { number: '30', name: 'RUN', electricalType: 'input', side: 'right' },
      { number: '29', name: 'GP22', electricalType: 'bidirectional', side: 'right' },
      { number: '28', name: 'GND', electricalType: 'power_in', side: 'right' },
      { number: '27', name: 'GP21', electricalType: 'bidirectional', side: 'right' },
      { number: '26', name: 'GP20', electricalType: 'bidirectional', side: 'right' },
      { number: '25', name: 'GP19', electricalType: 'bidirectional', side: 'right' },
      { number: '24', name: 'GP18', electricalType: 'bidirectional', side: 'right' },
      { number: '23', name: 'GND', electricalType: 'power_in', side: 'right' },
      { number: '22', name: 'GP17', electricalType: 'bidirectional', side: 'right' },
      { number: '21', name: 'GP16', electricalType: 'bidirectional', side: 'right' },
    ],
  },
  {
    name: 'Raspberry-Pi-Pico-W',
    referencePrefix: 'U',
    description: 'Raspberry Pi Pico W (RP2040 + CYW43439 Wi-Fi/BLE) 40-pin board, 3.3V logic',
    keywords: 'raspberry pi pico w rp2040 wifi ble 40pin 3.3v board mcu',
    meta: {
      variant: 'Raspberry Pi Pico W (RP2040 + Wi-Fi, 40-pin)',
      category: 'board',
      logicVoltageV: 3.3,
      supplyVoltageRange: '5V via Micro-USB (VBUS) or 1.8-5.5V via VSYS',
      verifiedDate: '2026-11-27',
      officialDocUrl: 'https://datasheets.raspberrypi.com/picow/pico-w-datasheet.pdf',
      physicalIdentification: '20 pins per side (40 total), Micro-USB port, metal CYW43439 Wi-Fi shield + triangular PCB antenna.',
      notes: 'Same external 40-pin header as Raspberry Pi Pico. Onboard LED controlled via CYW43439 (not GP25).',
    },
    pins: [
      { number: '1', name: 'GP0', electricalType: 'bidirectional', side: 'left' },
      { number: '2', name: 'GP1', electricalType: 'bidirectional', side: 'left' },
      { number: '3', name: 'GND', electricalType: 'power_in', side: 'left' },
      { number: '4', name: 'GP2', electricalType: 'bidirectional', side: 'left' },
      { number: '5', name: 'GP3', electricalType: 'bidirectional', side: 'left' },
      { number: '6', name: 'GP4', electricalType: 'bidirectional', side: 'left' },
      { number: '7', name: 'GP5', electricalType: 'bidirectional', side: 'left' },
      { number: '8', name: 'GND', electricalType: 'power_in', side: 'left' },
      { number: '9', name: 'GP6', electricalType: 'bidirectional', side: 'left' },
      { number: '10', name: 'GP7', electricalType: 'bidirectional', side: 'left' },
      { number: '11', name: 'GP8', electricalType: 'bidirectional', side: 'left' },
      { number: '12', name: 'GP9', electricalType: 'bidirectional', side: 'left' },
      { number: '13', name: 'GND', electricalType: 'power_in', side: 'left' },
      { number: '14', name: 'GP10', electricalType: 'bidirectional', side: 'left' },
      { number: '15', name: 'GP11', electricalType: 'bidirectional', side: 'left' },
      { number: '16', name: 'GP12', electricalType: 'bidirectional', side: 'left' },
      { number: '17', name: 'GP13', electricalType: 'bidirectional', side: 'left' },
      { number: '18', name: 'GND', electricalType: 'power_in', side: 'left' },
      { number: '19', name: 'GP14', electricalType: 'bidirectional', side: 'left' },
      { number: '20', name: 'GP15', electricalType: 'bidirectional', side: 'left' },
      { number: '40', name: 'VBUS', electricalType: 'power_in', side: 'right' },
      { number: '39', name: 'VSYS', electricalType: 'power_in', side: 'right' },
      { number: '38', name: 'GND', electricalType: 'power_in', side: 'right' },
      { number: '37', name: '3V3_EN', electricalType: 'input', side: 'right' },
      { number: '36', name: '3V3_OUT', electricalType: 'power_out', side: 'right' },
      { number: '35', name: 'ADC_VREF', electricalType: 'input', side: 'right' },
      { number: '34', name: 'GP28_ADC2', electricalType: 'bidirectional', side: 'right' },
      { number: '33', name: 'AGND', electricalType: 'power_in', side: 'right' },
      { number: '32', name: 'GP27_ADC1', electricalType: 'bidirectional', side: 'right' },
      { number: '31', name: 'GP26_ADC0', electricalType: 'bidirectional', side: 'right' },
      { number: '30', name: 'RUN', electricalType: 'input', side: 'right' },
      { number: '29', name: 'GP22', electricalType: 'bidirectional', side: 'right' },
      { number: '28', name: 'GND', electricalType: 'power_in', side: 'right' },
      { number: '27', name: 'GP21', electricalType: 'bidirectional', side: 'right' },
      { number: '26', name: 'GP20', electricalType: 'bidirectional', side: 'right' },
      { number: '25', name: 'GP19', electricalType: 'bidirectional', side: 'right' },
      { number: '24', name: 'GP18', electricalType: 'bidirectional', side: 'right' },
      { number: '23', name: 'GND', electricalType: 'power_in', side: 'right' },
      { number: '22', name: 'GP17', electricalType: 'bidirectional', side: 'right' },
      { number: '21', name: 'GP16', electricalType: 'bidirectional', side: 'right' },
    ],
  },
  {
    name: 'SSD1306-OLED-I2C',
    referencePrefix: 'DISP',
    description: '0.96-inch 128x64 Monochrome I2C OLED Display Module (SSD1306)',
    keywords: 'ssd1306 oled display i2c 128x64 screen module',
    meta: {
      variant: '0.96" SSD1306 4-pin I2C OLED Module',
      category: 'module',
      logicVoltageV: 3.3,
      supplyVoltageRange: '3.3V-5V DC (onboard 3.3V LDO on typical 4-pin breakouts)',
      verifiedDate: '2026-11-27',
      officialDocUrl: 'https://cdn-shop.adafruit.com/datasheets/SSD1306.pdf',
      physicalIdentification: '4-pin header (GND, VCC, SCL, SDA — verify pin order printed on PCB silkscreen before wiring).',
      notes: 'Default I2C address 0x3C. Typical draw ~20-25mA.',
      hasBuiltInI2cPullups: true,
    },
    pins: [
      { number: '1', name: 'VCC', electricalType: 'power_in', side: 'left' },
      { number: '2', name: 'GND', electricalType: 'power_in', side: 'left' },
      { number: '3', name: 'SCL', electricalType: 'input', side: 'left' },
      { number: '4', name: 'SDA', electricalType: 'bidirectional', side: 'left' },
    ],
  },
  {
    name: 'BME280-I2C-Breakout',
    referencePrefix: 'U',
    description: 'Bosch BME280 Temperature, Humidity & Barometric Pressure I2C Breakout (3.3V)',
    keywords: 'bme280 sensor temperature humidity pressure i2c weather module',
    meta: {
      variant: 'BME280 4-pin I2C Breakout (3.3V)',
      category: 'module',
      logicVoltageV: 3.3,
      supplyVoltageRange: '1.8V-3.6V (3.3V nominal)',
      verifiedDate: '2026-11-27',
      officialDocUrl: 'https://www.bosch-sensortec.com/media/boschsensortec/downloads/datasheets/bst-bme280-ds002.pdf',
      physicalIdentification: '4-pin header labeled VIN/VCC, GND, SCL, SDA and small square metal BME280 sensor package.',
      notes: '3.3V I2C sensor (0x76 or 0x77). Do not power bare 3.3V breakout directly from 5V.',
      hasBuiltInI2cPullups: true,
    },
    pins: [
      { number: '1', name: 'VCC', electricalType: 'power_in', side: 'left' },
      { number: '2', name: 'GND', electricalType: 'power_in', side: 'left' },
      { number: '3', name: 'SCL', electricalType: 'input', side: 'left' },
      { number: '4', name: 'SDA', electricalType: 'bidirectional', side: 'left' },
    ],
  },
  {
    name: 'HC-SR04-Ultrasonic',
    referencePrefix: 'U',
    description: 'HC-SR04 Ultrasonic Distance Sensor Module (5V supply & 5V ECHO output)',
    keywords: 'hc-sr04 hcsr04 ultrasonic distance sonar sensor 5v module',
    meta: {
      variant: 'HC-SR04 5V Ultrasonic Ranging Module',
      category: 'module',
      logicVoltageV: 5,
      supplyVoltageRange: '5V DC (15mA typical)',
      verifiedDate: '2026-11-27',
      officialDocUrl: 'https://cdn.sparkfun.com/datasheets/Sensors/Proximity/HCSR04.pdf',
      physicalIdentification: 'Dual silver cylindrical ultrasonic transducers (T/R), 4-pin header: VCC, TRIG, ECHO, GND.',
      notes: 'ECHO outputs 5V logic! Must use a voltage divider or level shifter before connecting ECHO to a 3.3V MCU (ESP32/Pico).',
      fiveVoltOutputPins: ['ECHO', '3'],
    },
    pins: [
      { number: '1', name: 'VCC', electricalType: 'power_in', side: 'left' },
      { number: '2', name: 'TRIG', electricalType: 'input', side: 'left' },
      { number: '3', name: 'ECHO', electricalType: 'output', side: 'right' },
      { number: '4', name: 'GND', electricalType: 'power_in', side: 'left' },
    ],
  },
  {
    name: 'TP4056-LiPo-Charger',
    referencePrefix: 'U',
    description: 'TP4056 1S LiPo Battery Charger Module with DW01A Protection (OUT+/OUT-)',
    keywords: 'tp4056 lipo li-ion battery charger dw01a protection module',
    meta: {
      variant: 'TP4056 + DW01A Protected 1S LiPo Charger Module',
      category: 'module',
      logicVoltageV: 5,
      supplyVoltageRange: '5V DC input (4.5-5.5V), 1S 3.7V/4.2V LiPo cell',
      verifiedDate: '2026-11-27',
      officialDocUrl: 'https://dlnmh9ip6v2uc.cloudfront.net/datasheets/Prototyping/TP4056.pdf',
      physicalIdentification: '6 solder pads (IN+/IN-, B+/B-, OUT+/OUT-), USB port, TP4056 + DW01A + FS8205A ICs.',
      notes: 'Connect battery strictly to B+/B- and load strictly to OUT+/OUT- so DW01A over-discharge protection stays active.',
      hasLipoProtection: true,
    },
    pins: [
      { number: '1', name: 'IN+', electricalType: 'power_in', side: 'left' },
      { number: '2', name: 'IN-', electricalType: 'power_in', side: 'left' },
      { number: '3', name: 'B+', electricalType: 'bidirectional', side: 'right' },
      { number: '4', name: 'B-', electricalType: 'bidirectional', side: 'right' },
      { number: '5', name: 'OUT+', electricalType: 'power_out', side: 'right' },
      { number: '6', name: 'OUT-', electricalType: 'power_out', side: 'right' },
    ],
  },
  {
    name: 'BSS138-I2C-LevelShifter',
    referencePrefix: 'U',
    description: '4-Channel Bidirectional Logic Level Converter (BSS138, 3.3V <-> 5V)',
    keywords: 'bss138 level shifter converter i2c 3.3v 5v bidirectional module',
    meta: {
      variant: '4-Channel BSS138 Bidirectional Level Shifter',
      category: 'module',
      logicVoltageV: 3.3,
      supplyVoltageRange: 'LV: 1.8-3.3V, HV: 3.3-5V (shared GND)',
      verifiedDate: '2026-11-27',
      officialDocUrl: 'https://cdn.sparkfun.com/datasheets/BreakoutBoards/Logic_Level_Bidirectional.pdf',
      physicalIdentification: 'Two 6-pin rows labeled HV1-4/HV/GND on one side and LV1-4/LV/GND on the other.',
      notes: 'Includes 10k pull-ups on both LV and HV sides; suitable for I2C, UART, and low-speed GPIO.',
      hasBuiltInI2cPullups: true,
    },
    pins: [
      { number: '1', name: 'LV1', electricalType: 'bidirectional', side: 'left' },
      { number: '2', name: 'LV2', electricalType: 'bidirectional', side: 'left' },
      { number: '3', name: 'LV', electricalType: 'power_in', side: 'left' },
      { number: '4', name: 'GND_LV', electricalType: 'power_in', side: 'left' },
      { number: '5', name: 'LV3', electricalType: 'bidirectional', side: 'left' },
      { number: '6', name: 'LV4', electricalType: 'bidirectional', side: 'left' },
      { number: '7', name: 'HV1', electricalType: 'bidirectional', side: 'right' },
      { number: '8', name: 'HV2', electricalType: 'bidirectional', side: 'right' },
      { number: '9', name: 'HV', electricalType: 'power_in', side: 'right' },
      { number: '10', name: 'GND_HV', electricalType: 'power_in', side: 'right' },
      { number: '11', name: 'HV3', electricalType: 'bidirectional', side: 'right' },
      { number: '12', name: 'HV4', electricalType: 'bidirectional', side: 'right' },
    ],
  },
  {
    name: 'L298N-MotorDriver',
    referencePrefix: 'U',
    description: 'L298N Dual H-Bridge DC/Stepper Motor Driver Module',
    keywords: 'l298n motor driver h-bridge dc stepper robot module',
    meta: {
      variant: 'L298N Dual H-Bridge Motor Driver Module',
      category: 'module',
      logicVoltageV: 5,
      supplyVoltageRange: 'Motor VM: 5-35V (7-12V typical); Logic 5V',
      verifiedDate: '2026-11-27',
      officialDocUrl: 'https://www.st.com/resource/en/datasheet/l298.pdf',
      physicalIdentification: 'Large black aluminum heatsink on L298N, blue 3-pin power screw terminal (12V/GND/5V), two 2-pin motor terminals (OUT1-4).',
      notes: 'Always connect module GND to MCU GND (common ground). Contains built-in flyback diodes.',
      isInductiveOrMotorDriver: true,
    },
    pins: [
      { number: '1', name: 'VM_12V', electricalType: 'power_in', side: 'left' },
      { number: '2', name: 'GND', electricalType: 'power_in', side: 'left' },
      { number: '3', name: '5V', electricalType: 'power_in', side: 'left' },
      { number: '4', name: 'ENA', electricalType: 'input', side: 'left' },
      { number: '5', name: 'IN1', electricalType: 'input', side: 'left' },
      { number: '6', name: 'IN2', electricalType: 'input', side: 'left' },
      { number: '7', name: 'IN3', electricalType: 'input', side: 'left' },
      { number: '8', name: 'IN4', electricalType: 'input', side: 'left' },
      { number: '9', name: 'ENB', electricalType: 'input', side: 'left' },
      { number: '10', name: 'OUT1', electricalType: 'output', side: 'right' },
      { number: '11', name: 'OUT2', electricalType: 'output', side: 'right' },
      { number: '12', name: 'OUT3', electricalType: 'output', side: 'right' },
      { number: '13', name: 'OUT4', electricalType: 'output', side: 'right' },
    ],
  },
  {
    name: 'TB6612FNG-MotorDriver',
    referencePrefix: 'U',
    description: 'TB6612FNG Dual MOSFET Motor Driver Breakout (1.2A/ch, 3.3V/5V logic)',
    keywords: 'tb6612fng motor driver h-bridge mosfet dc robot 3.3v module',
    meta: {
      variant: 'TB6612FNG Dual Motor Driver Breakout',
      category: 'module',
      logicVoltageV: 3.3,
      supplyVoltageRange: 'VM: 4.5-13.5V; VCC logic: 2.7-5.5V',
      verifiedDate: '2026-11-27',
      officialDocUrl: 'https://www.sparkfun.com/datasheets/Robotics/TB6612FNG.pdf',
      physicalIdentification: 'Compact 16-pin breakout labeled VM, VCC, GND, AO1/2, BO1/2, PWMA/B, AIN1/2, BIN1/2, STBY.',
      notes: 'Tie STBY high (to VCC or a GPIO) to enable outputs. Much lower voltage drop than L298N.',
      isInductiveOrMotorDriver: true,
    },
    pins: [
      { number: '1', name: 'VM', electricalType: 'power_in', side: 'left' },
      { number: '2', name: 'VCC', electricalType: 'power_in', side: 'left' },
      { number: '3', name: 'GND', electricalType: 'power_in', side: 'left' },
      { number: '4', name: 'PWMA', electricalType: 'input', side: 'left' },
      { number: '5', name: 'AIN1', electricalType: 'input', side: 'left' },
      { number: '6', name: 'AIN2', electricalType: 'input', side: 'left' },
      { number: '7', name: 'STBY', electricalType: 'input', side: 'left' },
      { number: '8', name: 'BIN1', electricalType: 'input', side: 'left' },
      { number: '9', name: 'BIN2', electricalType: 'input', side: 'left' },
      { number: '10', name: 'PWMB', electricalType: 'input', side: 'left' },
      { number: '11', name: 'AO1', electricalType: 'output', side: 'right' },
      { number: '12', name: 'AO2', electricalType: 'output', side: 'right' },
      { number: '13', name: 'BO1', electricalType: 'output', side: 'right' },
      { number: '14', name: 'BO2', electricalType: 'output', side: 'right' },
    ],
  },
  {
    name: 'Relay-Module-5V-Opto',
    referencePrefix: 'K',
    description: '1-Channel 5V Opto-Isolated Relay Module (built-in transistor & flyback diode)',
    keywords: 'relay 5v optocoupler switch module',
    meta: {
      variant: '1-Channel 5V Opto-Isolated Relay Module (SRD-05VDC-SL-C)',
      category: 'module',
      logicVoltageV: 5,
      supplyVoltageRange: '5V DC coil supply (~70mA); low-voltage DC load switching only in LabWare',
      verifiedDate: '2026-11-27',
      officialDocUrl: 'https://www.circuitbasics.com/wp-content/uploads/2015/11/SRD-05VDC-SL-C-Datasheet.pdf',
      physicalIdentification: 'Blue Songle 5V relay cube, 3-pin control header (VCC/GND/IN), 3-pin screw terminal (NO/COM/NC).',
      notes: 'Includes onboard driver transistor and flyback diode. Never use LabWare designs for AC mains (>50V).',
      isInductiveOrMotorDriver: true,
    },
    pins: [
      { number: '1', name: 'VCC', electricalType: 'power_in', side: 'left' },
      { number: '2', name: 'GND', electricalType: 'power_in', side: 'left' },
      { number: '3', name: 'IN', electricalType: 'input', side: 'left' },
      { number: '4', name: 'COM', electricalType: 'passive', side: 'right' },
      { number: '5', name: 'NO', electricalType: 'passive', side: 'right' },
      { number: '6', name: 'NC', electricalType: 'passive', side: 'right' },
    ],
  },
  {
    name: 'SG90-Servo',
    referencePrefix: 'M',
    description: 'TowerPro SG90 Micro Servo Motor (5V power, 50Hz PWM signal)',
    keywords: 'sg90 servo motor pwm actuator 5v robot',
    meta: {
      variant: 'TowerPro SG90 9g Micro Servo',
      category: 'module',
      logicVoltageV: 3.3,
      supplyVoltageRange: '4.8V-6V DC (up to 500-700mA stall current; power from dedicated 5V supply)',
      verifiedDate: '2026-11-27',
      officialDocUrl: 'http://www.ee.ic.ac.uk/pcheung/teaching/DE1_EE/stores/sg90_datasheet.pdf',
      physicalIdentification: 'Translucent blue micro servo with 3-wire cable: Brown=GND, Red=5V VCC, Orange=PWM.',
      notes: 'Do not power servo VCC from an MCU 3.3V pin or unbuffered USB logic rail; share common GND with MCU.',
      isInductiveOrMotorDriver: true,
    },
    pins: [
      { number: '1', name: 'VCC_5V', electricalType: 'power_in', side: 'left' },
      { number: '2', name: 'GND', electricalType: 'power_in', side: 'left' },
      { number: '3', name: 'PWM', electricalType: 'input', side: 'left' },
    ],
  },
];

export const MAKER_SYMBOL_META: Record<string, MakerSymbolVerificationMeta> = Object.fromEntries(
  MAKER_SYMBOL_DEFINITIONS.map((def) => [`LabWare_Maker:${def.name}`, def.meta]),
);

function escapeStr(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function fmtMm(n: number): string {
  return Number(n.toFixed(4)).toString();
}

/**
 * Deterministically renders `MAKER_SYMBOL_DEFINITIONS` into a 100% KiCad 10-valid
 * `.kicad_sym` library file with 2.54mm grid-aligned pins.
 */
export function buildMakerKicadSymFileContent(): string {
  const lines: string[] = [
    '(kicad_symbol_lib',
    '\t(version 20251024)',
    '\t(generator "labware_maker_library")',
    '\t(generator_version "2.0")',
  ];

  for (const def of MAKER_SYMBOL_DEFINITIONS) {
    const leftPins = def.pins.filter((p) => p.side === 'left');
    const rightPins = def.pins.filter((p) => p.side === 'right');
    const maxRows = Math.max(leftPins.length, rightPins.length, 2);

    // Body dimensions strictly aligned to 2.54mm KiCad grid
    const pitch = 2.54;
    const pinLen = 2.54;
    const halfH = Math.ceil((maxRows + 1) / 2) * pitch;
    const maxNameLen = Math.max(...def.pins.map((p) => p.name.length), 4);
    const halfW = (rightPins.length > 0 ? Math.max(5, Math.ceil(maxNameLen * 0.55) + 3) : Math.max(4, Math.ceil(maxNameLen * 0.6) + 2)) * pitch;

    const topY = halfH - pitch;

    lines.push(`\t(symbol "${escapeStr(def.name)}"`);
    lines.push('\t\t(pin_names (offset 1.016))');
    lines.push('\t\t(exclude_from_sim no)');
    lines.push('\t\t(in_bom yes)');
    lines.push('\t\t(on_board yes)');
    lines.push(
      `\t\t(property "Reference" "${escapeStr(def.referencePrefix)}" (at ${fmtMm(-halfW)} ${fmtMm(halfH + 1.27)} 0) (effects (font (size 1.27 1.27)) (justify left)))`,
    );
    lines.push(
      `\t\t(property "Value" "${escapeStr(def.name)}" (at ${fmtMm(-halfW)} ${fmtMm(-halfH - 1.27)} 0) (effects (font (size 1.27 1.27)) (justify left)))`,
    );
    lines.push(
      `\t\t(property "Footprint" "" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))`,
    );
    lines.push(
      `\t\t(property "Datasheet" "${escapeStr(def.meta.officialDocUrl)}" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))`,
    );
    lines.push(
      `\t\t(property "Description" "${escapeStr(def.description)}" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))`,
    );
    lines.push(
      `\t\t(property "ki_keywords" "${escapeStr(def.keywords)}" (at 0 0 0) (effects (font (size 1.27 1.27)) (hide yes)))`,
    );

    // Body graphics sub-symbol `_0_1`
    lines.push(`\t\t(symbol "${escapeStr(def.name)}_0_1"`);
    lines.push(
      `\t\t\t(rectangle (start ${fmtMm(-halfW)} ${fmtMm(halfH)}) (end ${fmtMm(halfW)} ${fmtMm(-halfH)}) (stroke (width 0.254) (type default)) (fill (type background)))`,
    );
    lines.push('\t\t)');

    // Pin sub-symbol `_1_1`
    lines.push(`\t\t(symbol "${escapeStr(def.name)}_1_1"`);
    leftPins.forEach((pin, idx) => {
      const y = topY - idx * pitch;
      const x = -(halfW + pinLen);
      lines.push(
        `\t\t\t(pin ${pin.electricalType} line (at ${fmtMm(x)} ${fmtMm(y)} 0) (length ${fmtMm(pinLen)}) (name "${escapeStr(pin.name)}" (effects (font (size 1.27 1.27)))) (number "${escapeStr(pin.number)}" (effects (font (size 1.27 1.27)))))`,
      );
    });
    rightPins.forEach((pin, idx) => {
      const y = topY - idx * pitch;
      const x = halfW + pinLen;
      lines.push(
        `\t\t\t(pin ${pin.electricalType} line (at ${fmtMm(x)} ${fmtMm(y)} 180) (length ${fmtMm(pinLen)}) (name "${escapeStr(pin.name)}" (effects (font (size 1.27 1.27)))) (number "${escapeStr(pin.number)}" (effects (font (size 1.27 1.27)))))`,
      );
    });
    lines.push('\t\t)');
    lines.push('\t\t(embedded_fonts no)');
    lines.push('\t)');
  }

  lines.push(')');
  lines.push('');
  return lines.join('\n');
}
