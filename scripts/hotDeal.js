const {Webhook, MessageBuilder} = require('discord-webhook-node');
const axios = require('axios');
const axiosCookieJarSupport = require('axios-cookiejar-support').default;
const tough = require('tough-cookie');
const cheerio = require('cheerio');
const redis = require('redis');
const client = redis.createClient({
    url: process.env.REDIS_URL || 'redis://localhost:6379'
}); // redis 연동
const hook = new Webhook(process.env.HOTDEAL_URL); // webhook 경로 등록
hook.setUsername('HotDeal Alert'); // BOT 이름 작성

/* 핫딜 데이터 컬렉션 호출 */
client.on('error', err => console.error('Redis Client Error', err));
(async () => {
    await client.connect();
})();


async function R_hotDeal() {
    try {
        /* 핫딜 페이지 스크래핑 연결 타임을 제한하여 무한 연결 상태 방지 */
        const html = await axios.get('https://bbs.ruliweb.com/market/board/1020', {timeout: 3000});
        const $ = cheerio.load(html.data);
        const crawlingResult = {};
        /* 해당 페이지 게시물의 class 명칭을 확인해 업로드 순서의 유저 게시물만 필터링 */
        const postLength = $('#board_list > div > div.board_main.theme_default > table > tbody > tr').length;
        for (let index = 1; index <= postLength; index++) {
            let postClassName = $('#board_list > div > div.board_main.theme_default > table > tbody > tr:nth-chil' +
                'd(' + index + ')').attr().class;
            if (postClassName === 'table_body blocktarget') {
                /* 해당 게시물의 id, 제목 값 파싱처리 */
                let postID = $('#board_list > div > div.board_main.theme_default > table > tbody > tr:nth-chil' +
                    'd(' + index + ') > td.id').text().replace(/\s/g, '');
                let postTitle = $('#board_list > div > div.board_main.theme_default > table > tbody > tr:nth-chil' +
                    'd(' + index + ') > td.subject > div > a.deco').contents().filter((_, el) => el.type === 'text').text().trim();
                crawlingResult[postID] = postTitle;
            }
        }

        /* 유효한 핫딜 게시물이 없으면 Redis 갱신을 하지 않고 구조 변경 여부 확인 */
        if (Object.keys(crawlingResult).length === 0) {
            throw new Error('No Ruliweb hot deal posts found');
        }
        console.log(`Successfully fetched Ruliweb hot deals: ${Object.keys(crawlingResult).length}`);

        const hotDealData = await client.sMembers('hotDealData');
        /* 해당 컬렉션 존재 시 저장되지 않은 스크래핑 값을 신규 게시물로 판별해 메시지 전송 및 업데이트 */
        if (hotDealData.length != 0) {
            const FilterNewData = Object
                .keys(crawlingResult)
                .filter(item => !hotDealData.includes(item));
            if (FilterNewData.length != 0) {
                const newData = FilterNewData.reduce((acc, key) => {
                    acc[key] = crawlingResult[key]
                    return acc;
                }, {});
                for (const key in newData) {
                    const embed = new MessageBuilder()
                        .setTitle(newData[key])
                        .setAuthor(
                            "HotDeal",
                            'https://img.ruliweb.com/img/2016/icon/ruliweb_icon_144_144.png'
                        )
                        .setURL('https://bbs.ruliweb.com/market/board/1020/read/' + key) // 메시지 클릭 시 해당 게시물 주소로 연결
                        .setColor('#181696')
                        .setTimestamp();
                    await hook.send(embed);
                }
                await client.del('hotDealData');
                await client.sAdd('hotDealData', Object.keys(crawlingResult));
                console.log(`Successfully hotDealData Update! new=${FilterNewData.length}, total=${Object.keys(crawlingResult).length}`);
            } else {
                /* 신규 게시물이 없으면 Redis 값을 변경하지 않고 건너뜀 */
                console.log('No new Ruliweb hot deals found.');
            }
        } else { /* 컬렉션이 존재하지 않을 경우 스크래핑 값 전체 저장 */
            await client.sAdd('hotDealData', Object.keys(crawlingResult));
            console.log(`Successfully hotDealData Setup! total=${Object.keys(crawlingResult).length}`);
        }
    } catch (err) {
        const isTimeout = err.code === 'ECONNABORTED'
            || err.code === 'ETIMEDOUT'
            || /timeout/i.test(err.message || '');

        /* 기존 상태와 응답 정보를 함께 기록하여 원인 확인 가능하도록 처리 */
        console.error('From R_hotDeal:', {
            name: err.name,
            message: err.message,
            code: err.code,
            status: err.response?.status,
            statusText: err.response?.statusText,
            url: err.config?.url,
            timeout: err.config?.timeout,
            stack: err.stack
        });
        if (!isTimeout) {
            const embed = new MessageBuilder()
                .setTitle('핫딜 알림에 문제가 발생하였습니다.')
                .setAuthor(
                    "에러 알림",
                    'https://img.ruliweb.com/img/2016/icon/ruliweb_icon_144_144.png'
                )
                .setColor('#FF0000')
                .setTimestamp();
            await hook.send(embed);
        }
    }
}

async function Q_hotDeal() {
    try {
        axiosCookieJarSupport(axios);

        const quasarCookieJar = new tough.CookieJar();
        const quasarClient = axios.create({
            timeout: 3000,
            jar: quasarCookieJar,
            withCredentials: true,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Safari/537.36',
                'Referer': 'https://quasarzone.com/',
                'Accept-Language': 'ko-KR,ko;q=0.9'
            }
        });

        const warmupResponse = await quasarClient.get('https://quasarzone.com/');
        console.log('From Q_hotDeal warmup:', {
            status: warmupResponse.status,
            setCookie: warmupResponse.headers['set-cookie'] || null,
            contentType: warmupResponse.headers['content-type'] || null,
            cookie: quasarCookieJar.getCookieStringSync('https://quasarzone.com/') || null,
            bodyPrefix: String(warmupResponse.data).slice(0, 300)
        });

        const html = await quasarClient.get('https://quasarzone.com/bbs/qb_saleinfo');
        console.log('From Q_hotDeal response:', {
            status: html.status,
            setCookie: html.headers['set-cookie'] || null,
            contentType: html.headers['content-type'] || null,
            cookie: quasarCookieJar.getCookieStringSync('https://quasarzone.com/') || null,
            bodyPrefix: String(html.data).slice(0, 300)
        });
        const $ = cheerio.load(html.data);
        const crawlingResult = {};

        /* 기본 테이블 내부의 행을 시도 */
        let rows = $('#frmSearch .list-board-wrap table tbody tr');
        if (!rows.length) rows = $('table.market-type-list tbody tr');
        if (!rows.length) rows = $('.list-board-wrap table tbody tr');

        if (rows.length) {
            rows.each((_, el) => {
                const $el = $(el);
                let a = $el.find('td:nth-child(2) a').first();
                if (!a.length) a = $el.find('a[href*="/bbs/qb_saleinfo/"]').first();
                const href = a.attr('href') || '';
                const postID = href.split('/').pop() || null;
                const postTitle = a.find('span').text().trim() || a.text().trim() || $el.text().trim();
                if (postID) crawlingResult[postID] = postTitle;
            });
        } else {
            /* 테이블 기반으로 수집하지 못한 경우 페이지 전체를 스캔하여 게시물 링크 패턴으로 대체 수집 */
            $('a[href*="/bbs/qb_saleinfo/views/"]').each((_, aEl) => {
                const a = $(aEl);
                const href = a.attr('href') || '';
                const id = href.split('/').pop() || null;
                const title = a.find('span').text().trim() || a.text().trim();
                if (id) crawlingResult[id] = title;
            });
        }

        /* 유효한 핫딜 게시물이 없으면 Redis 갱신을 하지 않고 구조 변경 여부 확인 */
        if (Object.keys(crawlingResult).length === 0) {
            throw new Error('No Quasarzone hot deal posts found');
        }
        console.log(`Successfully fetched Quasarzone hot deals: ${Object.keys(crawlingResult).length}`);

        const qHotDealData = await client.sMembers('qHotDealData');
        if (qHotDealData.length != 0) {
            const FilterNewData = Object.keys(crawlingResult).filter(item => !qHotDealData.includes(item));
            if (FilterNewData.length != 0) {
                const newData = FilterNewData.reduce((acc, key) => { acc[key] = crawlingResult[key]; return acc; }, {});
                for (const key in newData) {
                    const embed = new MessageBuilder()
                        .setTitle(newData[key])
                        .setAuthor("HotDeal", 'https://img2.quasarzone.com/level/c5449a659000c04b0c54f45a023a1d97.png')
                        .setURL('https://quasarzone.com/bbs/qb_saleinfo/views/' + key)
                        .setColor('#181696')
                        .setTimestamp();
                    await hook.send(embed);
                }
                await client.del('qHotDealData');
                await client.sAdd('qHotDealData', Object.keys(crawlingResult));
                console.log(`Successfully qHotDealData Update! new=${FilterNewData.length}, total=${Object.keys(crawlingResult).length}`);
            } else {
                /* 신규 게시물이 없으면 Redis 값을 변경하지 않고 건너뜀 */
                console.log('No new Quasarzone hot deals found.');
            }
        } else {
            await client.sAdd('qHotDealData', Object.keys(crawlingResult));
            console.log(`Successfully qHotDealData Setup! total=${Object.keys(crawlingResult).length}`);
        }
    } catch (err) {
        const responseBody = err.response?.data == null ? null : String(err.response.data).slice(0, 500);
        const isTimeout = err.code === 'ECONNABORTED'
            || err.code === 'ETIMEDOUT'
            || /timeout/i.test(err.message || '');

        console.error('From Q_hotDeal:', {
            name: err.name,
            message: err.message,
            code: err.code,
            method: err.config?.method?.toUpperCase(),
            url: err.config?.url,
            timeout: err.config?.timeout,
            status: err.response?.status,
            statusText: err.response?.statusText,
            responseHeaders: err.response?.headers,
            responseBody,
            stack: err.stack
        });

        if (!isTimeout) {
            const embed = new MessageBuilder()
                .setTitle('핫딜 알림에 문제가 발생하였습니다.')
                .setAuthor(
                    "에러 알림",
                    'https://img2.quasarzone.com/level/c5449a659000c04b0c54f45a023a1d97.png'
                )
                .setColor('#FF0000')
                .setTimestamp();
            await hook.send(embed);
        }
    }
}

module.exports = async function () {
    await R_hotDeal();
    // await Q_hotDeal();
};