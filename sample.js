    // const vectorSearch = await docsCollection.aggregate([
    //   {
    //     $vectorSearch: {
    //       index: "default",
    //       path: "embedding",
    //       queryVector: messageVector,//.data[0].embedding,
    //       numCandidates: 150,
    //       limit: 10,
    //     },
    //   },
    //   {
    //     $project: {
    //       _id: 0,
    //       text: 1,
    //       score: {
    //         $meta: "vectorSearchScore",
    //       },
    //     },
    //   },
    // ]);

    // res.json(vectorSearch);


    // let finalResult = []

    // for await(let doc of vectorSearch){
    //   finalResult.push(doc);
    // }
