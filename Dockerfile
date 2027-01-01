# Base 
FROM node:20-alpine As base 
WORKDIR /app

# Development
FROM base As development
ENV NODE_ENV=development
COPY package*.json ./
RUN npm install
RUN npm run prisma:generate
COPY . .
EXPOSE 3000
CMD ["npm" , "run", "start:dev"]

# Build 
FROM base as build
COPY package*.json ./
RUN npm install --only=production
COPY . .
RUN npm run prisma:generate
RUN npm run build

# Production
FROM base as production
ENV NODE_ENV=production
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
COPY package*.json ./
EXPOSE 3000
CMD ["node", "dist/main.js"]


# Staging
FROM production as staging
ENV NODE_ENV=staging
CMD ["node" , "--enable-source-maps", "dist/main.js"]