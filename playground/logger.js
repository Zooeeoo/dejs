/**
 * @author       zephyr
 * @description  统一控制台日志输出模块，格式: YYYY-MM-DD HH:mm:ss | LEVEL | 模块名 | 消息。
 *               仅负责格式化日志行；数据展示（表格/树/详情）归 core/display 一家
 */

import chalk from "chalk";

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//                          Ayu 颜色常量
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

const PALETTE = Object.freeze({
  canvas: "#0A0E14",
  foreground: "#B3B1AD",
  muted: "#626A73",
  border: "#3D424D",
  cyan: "#39BAE6",
  green: "#C2D94C",
  teal: "#95E6CB",
  amber: "#FFB454",
  red: "#F07178",
});

const C = {
  time: (text) => chalk.hex(PALETTE.green)(text),
  separator: (text) => chalk.hex(PALETTE.border)(text),
  module: (text) => chalk.hex(PALETTE.teal).bold(text),
  text: (text) => chalk.hex(PALETTE.foreground)(text),
};

const LEVELS = Object.freeze({
  info: { label: "INFO", color: PALETTE.cyan },
  success: { label: "SUCCESS", color: PALETTE.green },
  warn: { label: "WARN", color: PALETTE.amber },
  error: { label: "ERROR", color: PALETTE.red },
});

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//                              工具函数
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * 返回当前日期时间的 YYYY-MM-DD HH:mm:ss 字符串
 * @returns {string}
 */
const dt = () => {
  const n = new Date();
  const p = (v) => String(v).padStart(2, "0");
  return `${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())} ${p(n.getHours())}:${p(n.getMinutes())}:${p(n.getSeconds())}`;
};

/**
 * 将日志等级渲染为统一宽度的彩色标签
 * @param {string} level
 * @returns {string}
 */
function badge(level) {
  const { label, color } = LEVELS[level] || LEVELS.info;
  return chalk
    .bgHex(color)
    .hex(PALETTE.canvas)
    .bold(` ${label.padEnd(7)} `);
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//                            Logger 类
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

class Logger {
  /**
   * @param {string} name - 模块名称
   */
  constructor(name) {
    this._name = name;
  }

  /**
   * 输出 INFO 级别日志
   * @param {string} msg
   */
  info(msg) {
    this._emit("info", msg);
  }

  /**
   * 输出 SUCCESS 级别日志
   * @param {string} msg
   */
  success(msg) {
    this._emit("success", msg);
  }

  /**
   * 输出 WARN 级别日志
   * @param {string} msg
   */
  warn(msg) {
    this._emit("warn", msg);
  }

  /**
   * 输出 ERROR 级别日志
   * @param {string} msg
   */
  error(msg) {
    this._emit("error", msg);
  }

  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
  //                             内部方法
  // ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

  _emit(level, msg) {
    const output = `${C.time(dt())} ${C.separator("|")} ${badge(level)} ${C.separator("|")} ${C.module(this._name)} ${C.separator("|")} ${C.text(String(msg))}`;
    if (level === "error") console.error(output);
    else console.log(output);
  }
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//                          logger 构建器
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * 创建 Logger 实例
 * @param {string} name - 模块名称，出现在日志第三列
 * @returns {Logger}
 */
export function createLogger(name) {
  return new Logger(name);
}
