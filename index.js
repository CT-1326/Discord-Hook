const express = require('express');
const app = express();
const port = 3000;
const schedule = require('node-schedule');
require('dotenv').config();
const drug = require('./scripts/drug');
const hotDeal = require('./scripts/hotDeal');
const wanted = require('./scripts/wanted');

const isProduction = process.env.NODE_ENV === 'production';

app.get('/', (req, res) => {
    res.send('Hello World!');
});

if (isProduction) {
    /* 배포 환경에서는 스케줄러로 각 모듈 실행 */
    schedule.scheduleJob('0 22 * * *', function () {
        drug();
    });
    schedule.scheduleJob('0 11 * * *', function () {
        drug();
    });
    schedule.scheduleJob('*/10 * * * *', function () {
        hotDeal();
    });
    schedule.scheduleJob('0 24 * * *', function () {
        wanted();
    });
} else {
    /* 로컬 환경에서는 GET 요청으로 모듈 개별 테스트 */
    app.get('/wanted', async (req, res) => {
        await wanted();
        res.send('Wanted');
    });
    app.get('/hotDeal', async (req, res) => {
        await hotDeal();
        res.send('HotDeal');
    });
    app.get('/drug', async (req, res) => {
        await drug();
        res.send('Drug');
    });
}

app.listen(port, () => {
    console.log(`Example app listening on port ${port} (${isProduction ? 'production' : 'local'})`);
});
