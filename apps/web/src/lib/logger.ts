/**
 * Logs only in development mode
 */
const logger = (...args: any[]) => {
  if (process.env.NODE_ENV !== "production") {
    return console.log(...args);
  }
};

export default logger;
