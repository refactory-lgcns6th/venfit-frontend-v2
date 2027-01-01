FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM nginx:1.30-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce
# 바탕 이미지에 아직 반영되지 않은 취약점 수정판
RUN apk upgrade --no-cache busybox busybox-binsh ssl_client
COPY nginx.conf /etc/nginx/nginx.conf
COPY --from=build /src/dist /srv
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["nginx", "-g", "daemon off;"]
