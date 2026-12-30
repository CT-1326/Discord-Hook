const {Webhook, MessageBuilder} = require('discord-webhook-node');
const axios = require('axios');
const redis = require('redis');

/* Redis 연동 */
const client = redis.createClient({
    url: process.env.REDIS_URL || 'redis://localhost:6379'
});
/* Discord webhook 경로 등록 */
const hook = new Webhook(process.env.WANTED_URL);
hook.setUsername('Wanted Alert');

/* Redis 데이터 컬렉션 호출 */
client.on('error', err => console.error('Redis Client Error', err));
(async () => {
    await client.connect();
})();

module.exports = async function wanted() {
    try {
        const crawlingResult = {};
        const limit = 20;
        let offset = 0;

        /* 원티드 목록 API를 offset 단위로 전체 조회 */
        while (true) {
            const response = await axios.get(
                'https://www.wanted.co.kr/api/chaos/navigation/v1/results',
                {
                    timeout: 5000,
                    params: {
                        country: 'jp',
                        tag_id: 10525,
                        job_group_id: 518,
                        start_year: 0,
                        end_year: 3,
                        limit: limit,
                        offset: offset
                    },
                    headers: {
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                        'Accept-Language': 'ko-KR,ko;q=0.9',
                        'Referer': 'https://www.wanted.co.kr/'
                    }
                }
            );

            const jobs = response.data?.data || [];
            if (jobs.length === 0) break;

            jobs.forEach(job => {
                if (job.id && job.position && job.address?.country === '일본'
                    && (job.is_newbie || job.annual_from <= 3)) {
                    crawlingResult[job.id] = job.position.trim();
                }
            });

            console.log(`Successfully fetched Wanted jobs: offset=${offset}, count=${jobs.length}`);
            if (jobs.length < limit) break;
            offset += limit;
        }

        /* 유효한 구인정보가 없으면 구조 변경 또는 차단 여부 확인 */
        if (Object.keys(crawlingResult).length === 0) {
            throw new Error('No Wanted job cards found');
        }
        console.log(`Successfully fetched total Wanted jobs: ${Object.keys(crawlingResult).length}`);

        /* Redis에 저장된 구인정보 ID 호출 */
        const wantedData = await client.sMembers('wantedJobData');
        if (wantedData.length !== 0) {
            /* Redis에 저장되지 않은 신규 공고 판별 */
            const newJobIds = Object.keys(crawlingResult).filter(jobId => !wantedData.includes(jobId));
            if (newJobIds.length !== 0) {
                /* 신규 구인정보 Discord 알림 전송 */
                for (const jobId of newJobIds) {
                    const embed = new MessageBuilder()
                        .setTitle(crawlingResult[jobId])
                        .setAuthor(
                            'Wanted',
                            'https://www.wanted.co.kr/favicon.ico'
                        )
                        .setURL('https://www.wanted.co.kr/wd/' + jobId)
                        .setColor('#36A2EB')
                        .setTimestamp();
                    await hook.send(embed);
                }

                /* 신규 데이터 반영을 위해 기존 Redis 데이터 갱신 */
                await client.del('wantedJobData');
                await client.sAdd('wantedJobData', Object.keys(crawlingResult));
                console.log('Successfully wantedJobData Update!');
            }
        } else { /* 최초 실행 시 전체 구인정보 ID 저장 */
            await client.sAdd('wantedJobData', Object.keys(crawlingResult));
            console.log('Successfully wantedJobData Setup!');
        }
    } catch (err) {
        const isTimeout = err.code === 'ECONNABORTED'
            || err.code === 'ETIMEDOUT'
            || /timeout/i.test(err.message || '');

        console.error('From wanted:', {
            name: err.name,
            message: err.message,
            code: err.code,
            status: err.response?.status,
            statusText: err.response?.statusText,
            url: err.config?.url,
            stack: err.stack
        });

        if (!isTimeout) {
            const embed = new MessageBuilder()
                .setTitle('원티드 구인정보 알림에 문제가 발생하였습니다.')
                .setAuthor(
                    '에러 알림',
                    'https://www.wanted.co.kr/favicon.ico'
                )
                .setColor('#FF0000')
                .setTimestamp();
            await hook.send(embed);
        }
    }
};
