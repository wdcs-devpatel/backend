const amqp = require("amqplib");

let channel;

const connectRabbitMQ = async () => {
  try {
    const connection = await amqp.connect(process.env.RABBITMQ_URL || "amqp://localhost");
    channel = await connection.createChannel();

    console.log("RabbitMQ Connected");

    return channel;
  } catch (error) {
    console.error("RabbitMQ Connection Error:", error);
  }
};

const getChannel = () => {
  if (!channel) {
    throw new Error("RabbitMQ channel not initialized. Call connectRabbitMQ first.");
  }
  return channel;
};

module.exports = { connectRabbitMQ, getChannel };